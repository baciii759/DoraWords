import { createHmac, randomBytes, randomInt, scryptSync, timingSafeEqual } from "node:crypto";
import data from "../data.js";
import { reviewId } from "./room-revision.mjs";

const byWord = new Map(data.lexicon.map((entry, index) => [entry.w, index]));
const CODE_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
const CODE_LENGTH = 6;
const ROOM_TTL = 24 * 3600000;
const PASSWORD_MIN = 4;
const PASSWORD_MAX = 32;
const VISIBILITIES = new Set(["public", "private"]);
const MODES = new Set(["solo", "shared"]);

function normalizeCode(value) {
  if (typeof value !== "string") return "";
  return value.trim().toUpperCase();
}

function validCode(code) {
  return new RegExp("^[A-Z0-9]{" + CODE_LENGTH + "}$").test(code);
}

function validPassword(value) {
  if (typeof value !== "string" || Buffer.byteLength(value, "utf8") > 128) return null;
  const length = Array.from(value).length;
  if (length < PASSWORD_MIN || length > PASSWORD_MAX || !value.trim()) return null;
  return value;
}

function sameSecret(expected, actual) {
  const left = Buffer.from(String(expected || ""), "utf8");
  const right = Buffer.from(String(actual || ""), "utf8");
  return left.length > 0 && left.length === right.length && timingSafeEqual(left, right);
}

export function openRooms(db, { now = Date.now, chooseWord, player, report, review, maxPlayers = 8 } = {}) {
  db.exec(`
    PRAGMA foreign_keys=ON;
    CREATE TABLE IF NOT EXISTS room_secret (
      id INTEGER PRIMARY KEY CHECK(id=1),
      secret BLOB NOT NULL
    );
    CREATE TABLE IF NOT EXISTS rooms (
      code TEXT PRIMARY KEY,
      host_player INTEGER NOT NULL,
      status TEXT NOT NULL CHECK(status IN ('waiting','racing','finished')),
      round_no INTEGER NOT NULL DEFAULT 1,
      word TEXT,
      last_word TEXT,
      mode TEXT NOT NULL DEFAULT 'solo',
      visibility TEXT NOT NULL DEFAULT 'public',
      password_salt BLOB,
      password_hash BLOB,
      invite_token TEXT,
      started_at INTEGER,
      finished_at INTEGER,
      winner_player INTEGER,
      winner_name TEXT,
      winner_guesses INTEGER,
      version INTEGER NOT NULL DEFAULT 1,
      created_at INTEGER NOT NULL,
      updated_at INTEGER NOT NULL
    ) WITHOUT ROWID;
    CREATE TABLE IF NOT EXISTS room_players (
      code TEXT NOT NULL REFERENCES rooms(code) ON DELETE CASCADE,
      player INTEGER NOT NULL,
      joined_at INTEGER NOT NULL,
      guesses INTEGER NOT NULL DEFAULT 0,
      PRIMARY KEY(code,player)
    ) WITHOUT ROWID;
    CREATE INDEX IF NOT EXISTS room_players_order ON room_players(code,joined_at,player);
    CREATE TABLE IF NOT EXISTS room_guesses (
      code TEXT NOT NULL REFERENCES rooms(code) ON DELETE CASCADE,
      player INTEGER NOT NULL,
      round_no INTEGER NOT NULL,
      fingerprint TEXT NOT NULL,
      word TEXT,
      score REAL NOT NULL,
      exact INTEGER NOT NULL DEFAULT 0,
      created_at INTEGER NOT NULL,
      PRIMARY KEY(code,player,round_no,fingerprint)
    ) WITHOUT ROWID;
  `);
  const roomColumns = new Set(db.prepare("PRAGMA table_info(rooms)").all().map(column => column.name));
  for (const [name, definition] of [
    ["mode", "TEXT NOT NULL DEFAULT 'solo'"],
    ["visibility", "TEXT NOT NULL DEFAULT 'public'"],
    ["password_salt", "BLOB"],
    ["password_hash", "BLOB"],
    ["invite_token", "TEXT"]
  ]) {
    if (!roomColumns.has(name)) db.exec("ALTER TABLE rooms ADD COLUMN " + name + " " + definition);
  }
  const guessColumns = new Set(db.prepare("PRAGMA table_info(room_guesses)").all().map(column => column.name));
  if (!guessColumns.has("word")) db.exec("ALTER TABLE room_guesses ADD COLUMN word TEXT");
  db.prepare("INSERT OR IGNORE INTO room_secret(id,secret) VALUES(1,?)").run(randomBytes(32));
  const secret = db.prepare("SELECT secret FROM room_secret WHERE id=1").get().secret;

  const getRoom = db.prepare("SELECT * FROM rooms WHERE code=?");
  const getMember = db.prepare("SELECT * FROM room_players WHERE code=? AND player=?");
  const getPlayers = db.prepare(`
    SELECT p.id,p.name,r.guesses,r.joined_at
    FROM room_players r JOIN players p ON p.id=r.player
    WHERE r.code=? ORDER BY r.joined_at ASC, p.id ASC
  `);
  const countPlayers = db.prepare("SELECT count(*) AS count FROM room_players WHERE code=?");
  const insertRoom = db.prepare(`
    INSERT INTO rooms(code,host_player,status,round_no,version,mode,visibility,password_salt,password_hash,
      invite_token,created_at,updated_at)
    VALUES(?,?,'waiting',1,1,?,?,?,?,?,?,?)
  `);
  const insertMember = db.prepare("INSERT INTO room_players(code,player,joined_at) VALUES(?,?,?)");
  const touchRoom = db.prepare("UPDATE rooms SET version=version+1,updated_at=? WHERE code=?");
  const deleteRoom = db.prepare("DELETE FROM rooms WHERE code=?");
  const removeMember = db.prepare("DELETE FROM room_players WHERE code=? AND player=?");
  const resetPlayers = db.prepare("UPDATE room_players SET guesses=0 WHERE code=?");
  const clearGuesses = db.prepare("DELETE FROM room_guesses WHERE code=?");
  const expireRooms = db.prepare("DELETE FROM rooms WHERE updated_at<?");
  const getGuess = db.prepare(`
    SELECT score,exact,fingerprint,created_at FROM room_guesses
    WHERE code=? AND player=? AND round_no=? AND fingerprint=?
  `);
  const sharedGuess = db.prepare("SELECT 1 FROM room_guesses WHERE code=? AND round_no=? AND word=? COLLATE NOCASE LIMIT 1");
  const addGuess = db.prepare(`
    INSERT INTO room_guesses(code,player,round_no,fingerprint,word,score,exact,created_at)
    VALUES(?,?,?,?,?,?,?,?)
  `);
  const addPlayerGuess = db.prepare("UPDATE room_players SET guesses=guesses+1 WHERE code=? AND player=?");
  const saveRound = db.prepare(`
    UPDATE rooms SET status='racing',word=?,started_at=?,finished_at=NULL,
      winner_player=NULL,winner_name=NULL,winner_guesses=NULL,
      version=version+1,updated_at=? WHERE code=?
  `);
  const saveFinished = db.prepare(`
    UPDATE rooms SET status='finished',finished_at=?,winner_player=?,winner_name=?,
      winner_guesses=?,version=version+1,updated_at=? WHERE code=?
  `);
  const saveRematch = db.prepare(`
    UPDATE rooms SET status='waiting',round_no=round_no+1,last_word=word,word=NULL,
      started_at=NULL,finished_at=NULL,winner_player=NULL,winner_name=NULL,
      winner_guesses=NULL,version=version+1,updated_at=? WHERE code=?
  `);
  const saveHost = db.prepare("UPDATE rooms SET host_player=?,version=version+1,updated_at=? WHERE code=?");
  const previousMember = db.prepare(`
    SELECT player FROM room_players WHERE code=? ORDER BY joined_at ASC,player ASC LIMIT 1
  `);
  const listWaiting = db.prepare(`
    SELECT r.code,r.mode,r.visibility,r.round_no,r.status,r.created_at,r.updated_at,p.name AS host_name,
      (SELECT count(*) FROM room_players rp WHERE rp.code=r.code) AS players
    FROM rooms r JOIN players p ON p.id=r.host_player
    WHERE r.status='waiting'
    ORDER BY r.updated_at DESC,r.created_at DESC LIMIT 60
  `);
  const roundGuesses = db.prepare(`
    SELECT player,word,score,fingerprint,created_at FROM room_guesses
    WHERE code=? AND round_no=? ORDER BY score DESC,created_at ASC
  `);

  function transaction(fn) {
    db.exec("BEGIN IMMEDIATE");
    try {
      const result = fn();
      db.exec("COMMIT");
      return result;
    } catch (error) {
      if (db.isTransaction !== false) db.exec("ROLLBACK");
      throw error;
    }
  }

  function currentPlayer(key) {
    if (typeof player !== "function") throw new Error("Room player resolver missing");
    return player(key);
  }

  function cleanup(timestamp) {
    expireRooms.run(timestamp - ROOM_TTL);
  }

  function newCode() {
    let code = "";
    for (let index = 0; index < CODE_LENGTH; index++) {
      code += CODE_ALPHABET[randomInt(CODE_ALPHABET.length)];
    }
    return code;
  }

  function viewRoom(room, current) {
    const rows = getPlayers.all(room.code);
    const member = rows.find(row => row.id === current.id);
    const shared = room.mode === "shared";
    const histories = new Map();
    let revised=false;
    if (shared && room.status !== "waiting") {
      for (const row of rows) histories.set(row.id, []);
      const guesses=roundGuesses.all(room.code,room.round_no);
      const display=review?.();
      if (display) {
        for (const guess of guesses) {
          const score=display.get(reviewId(guess));
          if (score===undefined) continue;
          guess.score=score;
          revised=true;
        }
        if (revised) guesses.sort((a,b)=>b.score-a.score||a.created_at-b.created_at);
      }
      for (const guess of guesses) {
        const history = histories.get(guess.player);
        if (history) history.push({ word: guess.word, score: guess.score });
      }
    }
    return {
      code: room.code,
      status: room.status,
      host: room.host_player === current.id,
      roundNo: room.round_no,
      // The pre-upgrade client only renders a new snapshot when this changes.
      version: room.version+(revised ? 1000000000 : 0),
      maxPlayers,
      mode: room.mode === "shared" ? "shared" : "solo",
      visibility: room.visibility === "private" ? "private" : "public",
      inviteToken: room.visibility === "private" ? room.invite_token : null,
      serverNow: now(),
      startedAt: room.started_at ?? null,
      finishedAt: room.finished_at ?? null,
      answer: room.status === "finished" ? room.word : null,
      winner: room.status === "finished" && room.winner_player
        ? {
            name: room.winner_name,
            guesses: room.winner_guesses,
            durationMs: Math.max(0, room.finished_at - room.started_at),
            you: room.winner_player === current.id
          }
        : null,
      me: { guesses: member?.guesses ?? 0 },
      players: rows.map(row => ({
        name: row.name,
        host: row.id === room.host_player,
        you: row.id === current.id,
        guesses: row.guesses
      })),
      shared: shared
        ? rows.map(row => ({
            name: row.name,
            host: row.id === room.host_player,
            you: row.id === current.id,
            guesses: row.guesses,
            history: histories.get(row.id) || []
          }))
        : null
    };
  }

  function failure(error, room, current) {
    return room && current ? { error, room: viewRoom(room, current) } : { error };
  }

  function list() {
    cleanup(now());
    return {
      rooms: listWaiting.all().map(row => ({
        code: row.code,
        mode: row.mode === "shared" ? "shared" : "solo",
        visibility: row.visibility === "private" ? "private" : "public",
        roundNo: row.round_no,
        hostName: row.host_name,
        players: row.players,
        maxPlayers,
        createdAt: row.created_at,
        updatedAt: row.updated_at
      }))
    };
  }

  function create(key, options = {}, login) {
    const current = currentPlayer(key);
    const timestamp = now();
    cleanup(timestamp);
    const visibility = options?.visibility === undefined ? "public" : options.visibility;
    if (!VISIBILITIES.has(visibility)) return { error: "invalid_visibility" };
    const mode = options?.mode === undefined ? "solo" : options.mode;
    if (!MODES.has(mode)) return { error: "invalid_mode" };
    let passwordSalt = null;
    let passwordHash = null;
    let inviteToken = null;
    if (visibility === "private") {
      const password = validPassword(options?.password);
      if (!password) return { error: "invalid_password" };
      passwordSalt = randomBytes(16);
      passwordHash = scryptSync(password, passwordSalt, 32);
      inviteToken = randomBytes(18).toString("base64url");
    }
    let code = "";
    for (let attempt = 0; attempt < 30; attempt++) {
      const candidate = newCode();
      if (getRoom.get(candidate)) continue;
      code = candidate;
      break;
    }
    if (!code) return { error: "room_unavailable" };
    transaction(() => {
      insertRoom.run(
        code, current.id, mode, visibility, passwordSalt, passwordHash, inviteToken, timestamp, timestamp
      );
      insertMember.run(code, current.id, timestamp);
      report?.(key,current.id,login,{kind:"create",time:timestamp,visibility,mode});
    });
    return { room: viewRoom(getRoom.get(code), current) };
  }

  function join(rawCode, key, credentials = {}, login) {
    const code = normalizeCode(rawCode);
    if (!validCode(code)) return { error: "invalid_code" };
    const current = currentPlayer(key);
    cleanup(now());
    const room = getRoom.get(code);
    if (!room) return { error: "room_not_found" };
    if (getMember.get(code, current.id)) return { room: viewRoom(room, current) };
    if (room.visibility === "private") {
      const invite = typeof credentials?.invite === "string" ? credentials.invite.trim() : "";
      const password = typeof credentials?.password === "string" ? credentials.password : "";
      let allowed = invite ? sameSecret(room.invite_token, invite) : false;
      if (!allowed && password) {
        const salt = room.password_salt ? Buffer.from(room.password_salt) : null;
        const expected = room.password_hash ? Buffer.from(room.password_hash) : null;
        if (salt && expected) {
          const actual = scryptSync(password, salt, 32);
          allowed = actual.length === expected.length && timingSafeEqual(actual, expected);
        }
      }
      if (!allowed) {
        if (invite && !password) return { error: "invalid_invite" };
        if (password) return { error: "wrong_password" };
        return { error: "password_required" };
      }
    }
    if (room.status === "racing") return { error: "room_started" };
    if (room.status === "finished") return { error: "room_closed" };
    if (countPlayers.get(code).count >= maxPlayers) return { error: "room_full" };
    const timestamp = now();
    transaction(() => {
      insertMember.run(code, current.id, timestamp);
      touchRoom.run(timestamp, code);
      report?.(key,current.id,login,{kind:"join",time:timestamp});
    });
    return { room: viewRoom(getRoom.get(code), current) };
  }

  function view(rawCode, key) {
    const code = normalizeCode(rawCode);
    if (!validCode(code)) return { error: "invalid_code" };
    const current = currentPlayer(key);
    const room = getRoom.get(code);
    if (!room) return { error: "room_not_found" };
    if (!getMember.get(code, current.id)) return { error: "not_in_room" };
    return { room: viewRoom(room, current) };
  }

  function start(rawCode, key, login) {
    const code = normalizeCode(rawCode);
    const current = currentPlayer(key);
    const room = getRoom.get(code);
    if (!room) return { error: "room_not_found" };
    if (room.host_player !== current.id) return failure("not_host", room, current);
    if (room.status === "racing") return failure("room_started", room, current);
    if (room.status === "finished") return failure("room_finished", room, current);
    if (countPlayers.get(code).count < 2) return failure("room_needs_players", room, current);
    if (typeof chooseWord !== "function") throw new Error("Room word chooser missing");
    const excluded = room.last_word ? [room.last_word] : [];
    const word = chooseWord(excluded);
    if (!byWord.has(word)) throw new Error("Room word missing from lexicon");
    const timestamp = now();
    transaction(() => {
      const fresh = getRoom.get(code);
      if (!fresh || fresh.status !== "waiting" || fresh.host_player !== current.id) {
        throw new Error("Room changed during start");
      }
      clearGuesses.run(code);
      resetPlayers.run(code);
      saveRound.run(word, timestamp, timestamp, code);
      report?.(key,current.id,login,{kind:"start",time:timestamp,roundNo:fresh.round_no,seats:countPlayers.get(code).count});
    });
    return { room: viewRoom(getRoom.get(code), current) };
  }

  function rematch(rawCode, key) {
    const code = normalizeCode(rawCode);
    const current = currentPlayer(key);
    const room = getRoom.get(code);
    if (!room) return { error: "room_not_found" };
    if (room.host_player !== current.id) return failure("not_host", room, current);
    if (room.status === "racing") return failure("room_started", room, current);
    if (room.status !== "finished") return failure("room_not_finished", room, current);
    const timestamp = now();
    transaction(() => {
      clearGuesses.run(code);
      resetPlayers.run(code);
      saveRematch.run(timestamp, code);
    });
    return { room: viewRoom(getRoom.get(code), current) };
  }

  function leave(rawCode, key) {
    const code = normalizeCode(rawCode);
    const current = currentPlayer(key);
    const room = getRoom.get(code);
    if (!room) return { error: "room_not_found" };
    if (!getMember.get(code, current.id)) return { error: "not_in_room" };
    if (room.status === "racing") return failure("room_busy", room, current);
    const timestamp = now();
    transaction(() => {
      removeMember.run(code, current.id);
      const remaining = countPlayers.get(code).count;
      if (!remaining) {
        deleteRoom.run(code);
      } else if (room.host_player === current.id) {
        saveHost.run(previousMember.get(code).player, timestamp, code);
      } else {
        touchRoom.run(timestamp, code);
      }
    });
    return { left: true };
  }

  function contextForGuess(rawCode, key, roundNo) {
    const code = normalizeCode(rawCode);
    const current = currentPlayer(key);
    const room = getRoom.get(code);
    if (!room) return { error: "room_not_found" };
    if (!getMember.get(code, current.id)) return { error: "not_in_room" };
    if (room.status === "waiting") return failure("room_waiting", room, current);
    if (room.status === "finished") return failure("room_finished", room, current);
    if (!Number.isInteger(roundNo) || roundNo !== room.round_no) {
      return failure("round_changed", room, current);
    }
    const targetId = byWord.get(room.word);
    if (targetId === undefined) return { error: "room_unavailable" };
    return { targetId, roundNo: room.round_no };
  }

  function commitGuess(rawCode, key, roundNo, word, score, exact, timestamp = now(), login) {
    const code = normalizeCode(rawCode);
    const current = currentPlayer(key);
    const room = getRoom.get(code);
    if (!room) return { error: "room_not_found" };
    if (!getMember.get(code, current.id)) return { error: "not_in_room" };
    if (room.status === "waiting") return failure("room_waiting", room, current);
    if (room.status === "finished") return failure("room_finished", room, current);
    if (roundNo !== room.round_no) return failure("round_changed", room, current);
    const fingerprint = createHmac("sha256", secret)
      .update(code + "/" + current.id + "/" + roundNo + "/" + word.toLowerCase())
      .digest("hex");
    const existing = getGuess.get(code, current.id, roundNo, fingerprint);
    if (existing) {
      return {
        room: viewRoom(room, current),
        score: review?.()?.get(reviewId(existing)) ?? existing.score,
        exact: Boolean(existing.exact),
        duplicate: true
      };
    }
    const rounded = Math.round(score * 100) / 100;
    transaction(() => {
      const fresh = getRoom.get(code);
      if (!fresh || fresh.status !== "racing" || fresh.round_no !== roundNo) {
        throw new Error("Room changed during guess");
      }
      addGuess.run(
        code, current.id, roundNo, fingerprint, room.mode === "shared" ? word : null,
        rounded, exact ? 1 : 0, timestamp
      );
      addPlayerGuess.run(code, current.id);
      report?.(key,current.id,login,{kind:"guess",time:timestamp,exact,startedAt:fresh.started_at});
      if (exact) {
        const member = getMember.get(code, current.id);
        if (room.mode !== "shared") clearGuesses.run(code);
        saveFinished.run(timestamp, current.id, current.name, member.guesses, timestamp, code);
      } else {
        touchRoom.run(timestamp, code);
      }
    });
    return { room: viewRoom(getRoom.get(code), current), score: rounded, exact, duplicate: false };
  }

  function previousGuesses(code,playerId,roundNo,words) {
    const room=getRoom.get(code);
    if (!room || room.status!=="racing" || room.round_no!==roundNo || !getMember.get(code,playerId)) return;
    const allowed=words.map(word=>{
      if(room.mode==="shared")return Boolean(sharedGuess.get(code,roundNo,word));
      const fp=createHmac("sha256",secret).update(code+"/"+playerId+"/"+roundNo+"/"+word.toLowerCase()).digest("hex");
      return Boolean(getGuess.get(code,playerId,roundNo,fp));
    });
    return {targetId:byWord.get(room.word),allowed};
  }

  return { list, create, join, view, start, rematch, leave, contextForGuess, commitGuess, previousGuesses };
}
