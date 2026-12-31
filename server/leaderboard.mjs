import { openIdentities } from "./identity.mjs";
import { openMetrics } from "./metrics.mjs";
import { DatabaseSync } from "node:sqlite";
import { createHash, createHmac, randomBytes } from "node:crypto";
import { mkdirSync } from "node:fs";
import { dirname } from "node:path";
import { openPuzzles } from "./puzzles.mjs";
import { openAchievements } from "./achievements.mjs";
import { openRoomReport } from "./room-report.mjs";
import { openRooms } from "./rooms.mjs";

const dayMs = 86400000;
export function dayAt(time) {
  return new Date(time + 8 * 3600000).toISOString().slice(0, 10);
}

// The private browser identifier is independent of the editable public display name.
export function browserKey(req, res) {
  let token = /(?:^|;\s*)dw_player=([a-f0-9]{64})(?:;|$)/.exec(req.headers.cookie || "")?.[1];
  if (!token) {
    token = randomBytes(32).toString("hex");
    const local = /^(?:127\.0\.0\.1|localhost|\[::1\])(?::\d+)?$/.test(req.headers.host || "");
    res.setHeader("Set-Cookie", "dw_player=" + token + "; HttpOnly; Path=/; SameSite=Lax; Max-Age=31536000" + (local ? "" : "; Secure"));
  }
  return createHash("sha256").update(token).digest("hex");
}

export function openBoard(dbPath = ":memory:", startedAt = Date.now(), pickDaily, rollout,
  accountsOnly = false, clock = Date.now, roomReview) {
  if (dbPath !== ":memory:") mkdirSync(dirname(dbPath), { recursive: true, mode: 0o700 });
  const db = new DatabaseSync(dbPath);
  db.exec(`
    PRAGMA busy_timeout=3000;
    PRAGMA journal_mode=WAL;
    PRAGMA foreign_keys=ON;
    CREATE TABLE IF NOT EXISTS players (
      id INTEGER PRIMARY KEY,
      browser_key TEXT NOT NULL UNIQUE,
      name TEXT NOT NULL COLLATE NOCASE UNIQUE
    );
    CREATE TABLE IF NOT EXISTS attempts (
      day TEXT NOT NULL, player INTEGER NOT NULL REFERENCES players(id),
      fingerprint TEXT NOT NULL,
      PRIMARY KEY(day,player,fingerprint)
    ) WITHOUT ROWID;
    CREATE TABLE IF NOT EXISTS finishes (
      id INTEGER PRIMARY KEY, day TEXT NOT NULL,
      player INTEGER NOT NULL REFERENCES players(id),
      guesses INTEGER NOT NULL CHECK(guesses>0),
      finished INTEGER NOT NULL, UNIQUE(day,player)
    );
    CREATE INDEX IF NOT EXISTS by_rank ON finishes(day,guesses,finished,id);
  `);
  const metrics = openMetrics(db, startedAt, accountsOnly);
  const achievements = openAchievements(db, clock);
  const puzzles = openPuzzles(db, pickDaily, dayAt(startedAt), rollout, {
    practiceOpened: (key, roundId, replacedRoundId) =>
      achievements.practiceOpened(player(key).id, roundId, replacedRoundId),
    practiceScored: (key, roundId, word, score, exact, timestamp) =>
      achievements.practiceScored(player(key).id, roundId, word, score, exact, timestamp)
  });
  const staffKey = openIdentities(db, dayAt(startedAt));
  if (accountsOnly) metrics.enableAccounts(staffKey);
  db.exec(`
    -- Identity migration can replace a browser row without firing its DELETE
    -- trigger. Keep the version attached to the surviving round, not its owner.
    DELETE FROM score_versions WHERE kind='practice'
      AND scope NOT IN (SELECT round_id FROM practice_rounds);

    CREATE TRIGGER IF NOT EXISTS clear_legacy_keys AFTER DELETE ON attempts
    WHEN NOT EXISTS (SELECT 1 FROM attempts WHERE day=OLD.day AND player=OLD.player)
    BEGIN
      DELETE FROM legacy_guess_keys WHERE day=OLD.day AND player=OLD.player;
    END;
  `);
  const queryPlayer = db.prepare("SELECT id,name FROM players WHERE browser_key=?");
  const newPlayer = db.prepare("INSERT OR IGNORE INTO players(browser_key,name) VALUES(?,?)");
  const rename = db.prepare("UPDATE OR IGNORE players SET name=? WHERE id=?");
  const finished = db.prepare("SELECT 1 FROM finishes WHERE day=? AND player=?");
  const pending = db.prepare(`
    SELECT count(*) AS guesses FROM attempts
    WHERE day=? AND player=(SELECT id FROM players WHERE browser_key=?)
  `);
  const addGuess = db.prepare("INSERT OR IGNORE INTO attempts VALUES(?,?,?)");
  const oldKeys = db.prepare("SELECT old_key FROM legacy_guess_keys WHERE day=? AND player=?");
  const hasGuess = db.prepare("SELECT 1 FROM attempts WHERE day=? AND player=? AND fingerprint=?");
  const finish = db.prepare(`
    INSERT INTO finishes(day,player,guesses,finished)
    SELECT day,player,count(*),? FROM attempts WHERE day=? AND player=? GROUP BY day,player
  `);
  const clearGuesses = db.prepare("DELETE FROM attempts WHERE day=? AND player=?");
  const clearPast = db.prepare("DELETE FROM attempts WHERE day<?");
  const ranked = db.prepare(`
    SELECT p.id,p.name,f.guesses,f.finished FROM finishes f
    JOIN ${accountsOnly ? "account_days p ON p.id=f.player AND p.day=f.day" : "players p ON p.id=f.player"}
    WHERE f.day=? ORDER BY f.guesses ASC, f.finished ASC, f.id ASC
  `);

  function player(key) {
    let row = queryPlayer.get(key);
    while (!row) {
      newPlayer.run(key, "玩家" + randomBytes(3).toString("hex").toUpperCase());
      row = queryPlayer.get(key);
    }
    return row;
  }

  let roomReport;
  const rooms = openRooms(db, {
    report(...args) {
      // Keep reporting inside the committing transaction, but never reject a
      // player's action solely because an optional aggregate failed.
      db.exec("SAVEPOINT record_room_metric");
      try {
        roomReport.record(...args);
        db.exec("RELEASE record_room_metric");
      } catch {
        db.exec("ROLLBACK TO record_room_metric; RELEASE record_room_metric");
        console.warn("Room activity not recorded");
      }
    },
    review() {
      if (!roomReview?.size) return;
      const config=rollout?.();
      if (config?.rooms && config?.upgradeActive && config?.version==="association-v5") return roomReview;
    },
    now: clock,
    player,
    chooseWord: excluded => puzzles.roomWord(dayAt(clock()), excluded)
  });

  roomReport = openRoomReport(db, {startedAt, accountsOnly, staffKey});

  function list(day, current) {
    const entries = ranked.all(day).map((row, index) => ({
      rank: index + 1, name: row.name, guesses: row.guesses,
      finishedAt: new Date(row.finished).toISOString(), mine: row.id === current.id
    }));
    return { date: day, player: { name: current.name }, total: entries.length,
      entries, me: entries.find(row => row.mine) || null };
  }

  function record(day, key, word, exact, time, login, score) {
    if (accountsOnly) {
      if (!login || staffKey(login)!==key) throw Error("Login required");
    }
    metrics.purgeStaff(day);
    const current = player(key);
    db.exec("BEGIN IMMEDIATE");
    try {
      if (finished.get(day, current.id)) {
        db.exec("ROLLBACK");
        return { locked: true, me: list(day, current).me };
      }
      clearPast.run(day);
      // Use a per-player, per-day digest solely to deduplicate retries and multiple tabs.
      const fingerprint = k => createHmac("sha256", k).update(day + "/" + word.toLowerCase()).digest("hex");
      const repeated = oldKeys.all(day, current.id).some(({ old_key }) =>
        hasGuess.get(day, current.id, fingerprint(old_key)));
      const firstGuess = !repeated && addGuess.run(day, current.id, fingerprint(key)).changes === 1;
      if (exact) {
        finish.run(time, day, current.id);
        clearGuesses.run(day, current.id);
      }
      // A first-guess win must already be visible to the filtered rank query.
      if (accountsOnly) metrics.captureStaff(day, key, login);
      const standing = exact ? list(day, current).me : null;
      const newlyUnlocked = achievements.dailyScored(current.id, day, word, exact, firstGuess,
        standing?.rank ?? null, time, Number.isFinite(score) ? score : 0);
      db.exec("COMMIT");
      return { locked: false, me: standing, newlyUnlocked };
    } catch (error) {
      db.exec("ROLLBACK");
      throw error;
    }
  }
  return {
    ...metrics,
    purgeStaff(day) {
      metrics.purgeStaff(day);
      roomReport.rollover(day);
    },
    snapshot(timestamp = clock(), selectedDate) {
      const report = metrics.snapshot(timestamp, selectedDate);
      if (!report) return null;
      return {...report, roomStats:roomReport.snapshot(report,timestamp)};
    },
    puzzles,
    rooms,
    staffKey,
    // Only confirmed attempts may be reviewed. No player, round or result
    // is ever created by this read-only path.
    previousGuesses(key,day,{mode,roundId,code,roundNo,words}) {
      const id=queryPlayer.get(key)?.id;
      if (!id) return;
      if (mode==="daily") {
        if (finished.get(day,id)) return;
        const keys=[key,...oldKeys.all(day,id).map(row=>row.old_key)];
        return {targetId:puzzles.existingDaily(day),allowed:words.map(word=>keys.some(k=>{
          const fp=createHmac("sha256",k).update(day+"/"+word.toLowerCase()).digest("hex");
          return Boolean(hasGuess.get(day,id,fp));
        }))};
      }
      if (mode==="practice") {
        const round=puzzles.roundForScore(key,roundId);
        if (!round) return;
        return {targetId:round.targetId,allowed:words.map(w=>achievements.hasPracticeGuess(id,roundId,w))};
      }
      if (mode==="room") return rooms.previousGuesses(code,id,roundNo,words);
    },
    playerId: key => player(key).id,
    pendingCount: (day, key) => pending.get(day, key).guesses,
    list: (day, key) => list(day, player(key)),
    standing(day, key) {
      const current = queryPlayer.get(key);
      return current && finished.get(day, current.id) ? list(day, current).me : null;
    },
    achievements,
    rename(day, key, name) {
      const current = player(key);
      db.exec("BEGIN IMMEDIATE");
      try {
        if (!rename.run(name, current.id).changes) {
          db.exec("ROLLBACK");
          return null;
        }
        const newlyUnlocked = achievements.renamed(current.id, clock());
        const result = { ...list(day, { ...current, name }), newlyUnlocked };
        db.exec("COMMIT");
        return result;
      } catch (error) {
        db.exec("ROLLBACK");
        throw error;
      }
    },
    record,
    close: () => db.close()
  };
}
