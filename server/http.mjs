import { createHash } from "node:crypto";
import { gatewayLogin } from "./identity.mjs";
import { createServer } from "node:http";
import { readFileSync } from "node:fs";
import { createAdmin } from "./admin.mjs";
import { createUpdates } from "./updates.mjs";
import { suggestions, migrationPublicKey } from "./puzzles.mjs";
import { isGuess, isWord } from "./scoring.mjs";
import { browserKey, dayAt, openBoard } from "./leaderboard.mjs";

const assets = new Map();
for (const [name, type] of Object.entries({
  "index.html": "text/html",
  "styles.css": "text/css",
  "daily.css": "text/css",
  "app.js": "text/javascript",
  "leaderboard.js": "text/javascript",
  "achievement-icons.js": "text/javascript",
  "achievements.js": "text/javascript",
  "room.js": "text/javascript",
  "score-history.js": "text/javascript",
  "THIRD_PARTY_NOTICES.md": "text/plain"
})) {
  assets.set("/" + name, { type, body: readFileSync(new URL("../" + name, import.meta.url)) });
}
assets.set("/", assets.get("/index.html"));
assets.set("/words.js", {
  type: "text/javascript",
  body: Buffer.from("window.DORA_SUGGESTIONS=" + JSON.stringify(suggestions) + ";")
});

// Bound rapid submissions per player without limiting a game's total guesses.
function limiter() {
  const buckets = new Map();
  return (key, now) => {
    const last = buckets.get(key);
    const amount = last ? Math.min(10, last.amount + Math.max(0, now - last.at) / 500) : 10;
    if (amount < 1) return false;
    buckets.delete(key);
    buckets.set(key, { at: now, amount: amount - 1 });
    if (buckets.size > 10000) buckets.delete(buckets.keys().next().value);
    return true;
  };
}

export function createApp(legacyScore, { dbPath, now = Date.now, accessFile, pickDaily, fullScore, associationScore, learnedScore, fifthScore, rollout, listener, roomReview,
  gameProxy = process.env.DORAWORDS_GAME_PROXY ?? (process.env.NODE_ENV === "production"
    ? process.env.DORAWORDS_ADMIN_PROXY ?? "" : null)
} = {}) {
  const accountsOnly = gameProxy !== null;
  const board = openBoard(dbPath, now(), pickDaily, rollout, accountsOnly, now, roomReview);
  const allow = limiter();
  const reviewLimit = limiter();
  const inReview = new Set();
  const livePolicy = () => rollout?.() ?? {};
  const upgrading = p => p.upgradeActive === true && ["association-v4","association-v5"].includes(p.version);
  const selectedScore = p => p.version === "association-v5" ? fifthScore : learnedScore;
  // New assignments are durable. The live switch leaves every previous
  // assignment intact and applies only when the current game accepts play.
  function gameScorer(version, legacy) {
    const policy=livePolicy();
    if (!legacy && upgrading(policy)) return selectedScore(policy);
    if (version === "association-v5") return fifthScore;
    if (version === null) return legacyScore;
    if (version === "full-v2") return fullScore;
    if (version === "association-v3") return associationScore;
    if (version === "association-v4") return learnedScore;
  }
  function roomScorer() {
    const p=livePolicy();
    return p.rooms && ["association-v4","association-v5"].includes(p.version) ? selectedScore(p) : legacyScore;
  }
  function playerKey(req, res) {
    const login = gatewayLogin(req);
    return login ? board.staffKey(login) : browserKey(req, res);
  }
  function dailyProgress(req, date, key, me) {
    if (!gatewayLogin(req)) return {};
    return { guesses: me?.guesses ?? board.pendingCount(date, key) };
  }
  function capture(req, key) {
    const login = gatewayLogin(req);
    if (!login) return;
    try {
      board.captureStaff(dayAt(now()), key, login);
    } catch {
      console.warn("Private activity label unavailable");
    }
  }
  let cleanup;
  function scheduleCleanup() {
    const interval = 86400000;
    const untilMidnight = interval - ((now() + 8 * 3600000) % interval);
    cleanup = setTimeout(() => {
      try { board.purgeStaff(dayAt(now())); }
      catch { console.warn("Daily cleanup deferred"); }
      scheduleCleanup();
    }, untilMidnight + 100);
    cleanup.unref();
  }
  scheduleCleanup();
  const admin = createAdmin({ accessFile, snapshot: board.snapshot, now });
  const updates = createUpdates(now);
  const server = listener || createServer({ requestTimeout: 15000, headersTimeout: 10000 });
  server.on("request", async (req, res) => {
    const path = req.url.split("?", 1)[0];
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.setHeader("Cache-Control", "no-store");
    if (admin(req, res, path)) return;
    const reply = (code, payload) => {
      res.writeHead(code, { "Content-Type": "application/json; charset=utf-8" });
      res.end(JSON.stringify(payload));
    };
    const roomErrorStatus = error => ({
      invalid_code: 400,
      invalid_visibility: 400,
      invalid_mode: 400,
      invalid_password: 400,
      password_required: 403,
      wrong_password: 403,
      invalid_invite: 403,
      not_host: 403,
      not_in_room: 403,
      room_not_found: 404,
      room_full: 409,
      room_started: 409,
      room_closed: 409,
      room_busy: 409,
      room_waiting: 409,
      room_finished: 409,
      room_not_finished: 409,
      room_needs_players: 409,
      round_changed: 409,
      room_unavailable: 503
    })[error] || 503;
    const replyRoom = result => {
      if (result.error) {
        return reply(roomErrorStatus(result.error), {
          error: result.error,
          ...(result.room ? { room: result.room } : {})
        });
      }
      return reply(200, result.left ? { ok: true } : result.room);
    };

    // Even GETs like the leaderboard can create a profile. Gate every game
    // API before lookup, rate limiting, inference or any per-request write.
    const home = path === "/" || path === "/index.html";
    if (accountsOnly && (home || path.startsWith("/api/"))) {
      const trusted = req.socket.remoteAddress === gameProxy;
      if (!trusted || !gatewayLogin(req)) {
        const status = trusted ? 401 : 403;
        if (!home) return reply(status, { error: "login_required" });
        res.writeHead(status, { "Content-Type": "text/html; charset=utf-8", "Content-Security-Policy": "default-src 'none'" });
        return res.end('<!doctype html><html lang="zh-CN"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>DoraWords · 请登录</title><h1>DoraWords</h1><p>未确认登录账号。请通过公司网关登录后刷新页面。</p></html>');
      }
    }

    if (req.method === "GET" || req.method === "HEAD") {
      if (path === "/healthz") return reply(200, { status: "ready" });
      if (path === "/api/migration-key") return reply(200, { publicKey: migrationPublicKey() });
      if (path === "/api/me") {
        return reply(200, { rtx: gatewayLogin(req) });
      }
      if (path === "/api/achievements") {
        try {
          return reply(200, board.achievements.view(playerKey(req, res)));
        } catch {
          return reply(503, { error: "achievements_unavailable" });
        }
      }
      if (path === "/api/rooms") {
        try {
          return reply(200, board.rooms.list());
        } catch {
          return reply(503, { error: "room_unavailable" });
        }
      }
      const roomView = /^\/api\/rooms\/([A-Za-z0-9]{6})$/.exec(path);
      if (roomView) {
        try {
          const result = board.rooms.view(roomView[1], playerKey(req, res));
          return result.error ? replyRoom(result) : reply(200, result.room);
        } catch {
          return reply(503, { error: "room_unavailable" });
        }
      }
      if (path === "/api/daily" || path === "/api/leaderboard") {
        try {
          const key = playerKey(req, res);
          if (req.method === "GET") capture(req, key);
          if (path === "/api/daily") {
            const date = dayAt(now());
            const me = board.standing(date, key);
            return reply(200, { date, me, ...dailyProgress(req, date, key, me) });
          }
          const since = new URLSearchParams(req.url.split("?")[1]).get("since");
          if (since && req.method === "GET") {
            await updates.wait(since, res);
            if (res.destroyed) return;
            if (since === updates.version()) return res.writeHead(204).end();
          }
          return reply(200, { ...board.list(dayAt(now()), key), version: updates.version() });
        } catch {
          return reply(503, { error: "board_unavailable" });
        }
      }
      const asset = assets.get(path);
      if (asset) {
        let body = asset.body;
        if (asset.type === "text/html") {
          const key = playerKey(req, res);
          const policy=livePolicy();
          if (upgrading(policy) && typeof selectedScore(policy)==="function") {
            const revision=policy.version==="association-v5"?"5":"4";
            body=Buffer.from(body.toString().replace("<html ", '<html data-score-revision="'+revision+'" '));
          }
          if (gatewayLogin(req)) {
            const scope = createHash("sha256").update("save/" + key).digest("hex").slice(0, 32);
            body = Buffer.from(body.toString().replace("<html ", '<html data-save-id="' + scope + '" '));
          }
        }
        res.writeHead(200, {
          "Content-Type": asset.type + "; charset=utf-8",
          "Content-Length": body.length,
          "Content-Security-Policy": "default-src 'self'; connect-src 'self'; img-src 'self' data:; style-src 'self' 'unsafe-inline'; object-src 'none'; base-uri 'none'"
        });
        return res.end(body);
      }
    }

    const roomAction = /^\/api\/rooms(?:\/([A-Za-z0-9]{6})\/(join|start|guess|rematch|leave))?$/.exec(path);
    if (!roomAction && !["/api/history-scores", "/api/score", "/api/profile", "/api/practice", "/api/achievements/read"].includes(path)) {
      return reply(404, { error: "not_found" });
    }
    if (req.method !== "POST") {
      res.setHeader("Allow", "POST");
      return reply(405, { error: "method_not_allowed" });
    }
    if (req.headers["sec-fetch-site"] === "cross-site") return reply(403, { error: "cross_site" });
    if (req.headers["content-type"]?.split(";")[0].trim().toLowerCase() !== "application/json") {
      return reply(415, { error: "expected_json" });
    }
    const limit = 1024;
    if (Number(req.headers["content-length"]) > limit) return reply(413, { error: "too_large" });
    let guess;
    try {
      const chunks = [];
      let bytes = 0;
      for await (const chunk of req) {
        bytes += chunk.length;
        if (bytes > limit) return reply(413, { error: "too_large" });
        chunks.push(chunk);
      }
      guess = JSON.parse(Buffer.concat(chunks).toString("utf8"));
    } catch {
      return reply(400, { error: "invalid_json" });
    }

    const day = dayAt(now());
    if (path === "/api/history-scores") {
      const policy=livePolicy();
      const reviewScore=selectedScore(policy);
      if (!upgrading(policy) || typeof reviewScore!=="function") return reply(409,{error:"not_upgrading"});
      const mode=guess?.mode;
      const words=guess?.words;
      const scopeValid = mode==="daily" ? guess.date===day :
        mode==="practice" ? typeof guess.roundId==="string" && guess.roundId.length>0 :
        mode==="room" && policy.rooms && typeof guess.code==="string" && /^[A-Z0-9]{6}$/.test(guess.code)
          && Number.isSafeInteger(guess.roundNo) && guess.roundNo>0;
      if (!scopeValid || !Array.isArray(words) || !words.length || words.length>16 ||
          !words.every(isWord) || Object.hasOwn(guess,"targetId") || Object.hasOwn(guess,"target")) {
        return reply(400,{error:"invalid_history"});
      }
      const key=playerKey(req,res);
      if (inReview.has(key) || inReview.size>=3 || !reviewLimit(key,now())) {
        res.setHeader("Retry-After","1");
        return reply(429,{error:"busy"});
      }
      inReview.add(key);
      try {
        const context=board.previousGuesses(key,day,guess);
        if (!Number.isInteger(context?.targetId)) return reply(409,{error:"round_changed"});
        const scores=[];
        for (const [i,word] of words.entries()) {
          if(res.destroyed) return;
          if (!context.allowed[i]) {scores.push(null);continue;}
          const result=await reviewScore({targetId:context.targetId,word});
          scores.push(!result.exact && Number.isFinite(result.score) ? result.score : null);
          // Share the existing serial model queue with live guesses, one word at a time.
          await new Promise(resolve=>setImmediate(resolve));
        }
        const currentPolicy=livePolicy();
        if((mode==="daily" && dayAt(now())!==day) || !upgrading(currentPolicy) || currentPolicy.version!==policy.version ||
           board.previousGuesses(key,day,guess)?.targetId!==context.targetId) return reply(409,{error:"round_changed"});
        return reply(200,{scores});
      } catch { return reply(503,{error:"scoring_unavailable"}); }
      finally { inReview.delete(key); }
    }
    if (path === "/api/achievements/read") {
      try {
        const key = playerKey(req, res);
        if (!allow(key, now())) {
          res.setHeader("Retry-After", "1");
          return reply(429, { error: "too_fast" });
        }
        return reply(200, board.achievements.markSeen(key));
      } catch {
        return reply(503, { error: "achievements_unavailable" });
      }
    }
    if (path === "/api/profile") {
      if (typeof guess?.name !== "string" || !/^[\u3400-\u9fffA-Za-z0-9]{2,12}$/.test(guess.name)) {
        return reply(400, { error: "invalid_name" });
      }
      try {
        const updated = board.rename(day, playerKey(req, res), guess.name);
        if (!updated) return reply(409, { error: "name_taken" });
        updates.changed();
        return reply(200, { ...updated, version: updates.version() });
      } catch {
        return reply(503, { error: "board_unavailable" });
      }
    }
    // Old tabs send their existing choice and check cosine locally. Never accept a
    // client-selected daily answer, and never use the legacy path for a v4 round.
    const legacy = path === "/api/score" && !req.headers["x-dorawords-client"] &&
      req.headers["sec-fetch-site"] === "same-origin" &&
      /(?:^|;\s*)dw_player=[a-f0-9]{64}(?:;|$)/.test(req.headers.cookie || "") &&
      isGuess(guess) && !Object.hasOwn(guess, "roundId") &&
      (guess.mode === "daily" || !Object.hasOwn(guess, "mode"));
    if (!guess || typeof guess !== "object" || Array.isArray(guess) ||
        (!legacy && Object.hasOwn(guess, "targetId")) || Object.hasOwn(guess, "target")) {
      return reply(400, { error: "invalid_guess" });
    }
    const daily = guess.mode === "daily";
    if (!roomAction) {
      if (path === "/api/practice") {
        if (!["resume", "new", "migrate"].includes(guess.action)) return reply(400, { error: "invalid_action" });
      } else {
        if (!isWord(guess.word) || (!daily && !legacy && guess.mode !== "practice")) {
          return reply(400, { error: "invalid_guess" });
        }
        if (daily && (guess.date !== day || (legacy && day !== board.puzzles.upgradeDay))) {
          return reply(409, { error: "day_changed", date: day });
        }
      }
    }
    try {
      const key = playerKey(req, res);
      if (!allow(key, now())) {
        res.setHeader("Retry-After", "1");
        return reply(429, { error: "too_fast" });
      }
      if (roomAction) {
        const login = gatewayLogin(req);
        const code = roomAction[1];
        const action = roomAction[2];
        if (!action) {
          return replyRoom(board.rooms.create(key, {
            visibility: guess?.visibility,
            mode: guess?.mode,
            password: guess?.password
          }, login));
        }
        if (action === "join") {
          return replyRoom(board.rooms.join(code, key, {
            password: guess?.password,
            invite: guess?.invite
          }, login));
        }
        if (action === "start") return replyRoom(board.rooms.start(code, key, login));
        if (action === "rematch") return replyRoom(board.rooms.rematch(code, key));
        if (action === "leave") return replyRoom(board.rooms.leave(code, key));
        if (!isWord(guess?.word) || !Number.isInteger(guess?.roundNo)) {
          return reply(400, { error: "invalid_guess" });
        }
        const scoreRoom=roomScorer();
        if (typeof scoreRoom !== "function") return reply(503, { error: "scoring_unavailable" });
        const context = board.rooms.contextForGuess(code, key, guess.roundNo);
        if (context.error) return replyRoom(context);
        const scored = await scoreRoom({ word: guess.word, targetId: context.targetId });
        if (!Number.isFinite(scored?.score) || typeof scored.exact !== "boolean") {
          return reply(503, { error: "scoring_unavailable" });
        }
        const result = board.rooms.commitGuess(
          code, key, context.roundNo, guess.word, scored.score, scored.exact, now(), login
        );
        return result.error ? replyRoom(result) : reply(200, result);
      }
      if (path === "/api/practice") {
        const roundId = guess.action === "migrate"
          ? board.puzzles.migrate(key, guess.sealed, now())
          : board.puzzles.practice(key, guess.action, day, now());
        if (!roundId) return reply(409, { error: "migration_failed" });
        return reply(200, { roundId });
      }
      const locked = me => reply(409, { error: "daily_completed", date: day, me });
      const previous = daily && board.standing(day, key);
      if (previous) {
        capture(req, key);
        return locked(previous);
      }
      const puzzle = daily ? board.puzzles.dailyForScore(day)
        : legacy ? { targetId: guess.targetId, version: null } : board.puzzles.roundForScore(key, guess.roundId);
      const expired = () => reply(409, { error: "round_changed" });
      if (!puzzle) return expired();
      // Old tabs require the legacy scoring protocol. Never mix engines on a full daily puzzle.
      if (legacy && puzzle.version !== null) return reply(409, { error: "day_changed", date: day });
      const score = gameScorer(puzzle.version,legacy);
      if (typeof score !== "function") return reply(503, { error: "scoring_unavailable" });
      const { score: value, exact, cosine } = await score({ word: guess.word, targetId: puzzle.targetId });
      const result = legacy ? { score: value, exact, cosine } : { score: value, exact };
      const timestamp = now();
      if (!daily) {
        let newlyUnlocked = [];
        if (!legacy) {
          const committed = board.puzzles.commitRound(
            key, guess.roundId, exact, timestamp, guess.word, value
          );
          if (!committed) return expired();
          newlyUnlocked = committed.newlyUnlocked;
        }
        try {
          board.recordPractice(timestamp, exact, board.playerId(key));
          capture(req, key);
        } catch {
          console.warn("Practice counter unavailable");
        }
        return reply(200, newlyUnlocked.length ? { ...result, newlyUnlocked } : result);
      }
      if (dayAt(timestamp) !== day) return reply(409, { error: "day_changed", date: dayAt(timestamp) });
      const record = board.record(day, key, guess.word, exact, timestamp, gatewayLogin(req), value);
      if (record.locked) return locked(record.me);
      if (!accountsOnly) capture(req, key);
      if (record.me) updates.changed();
      return reply(200, {
        ...result, standing: record.me, ...dailyProgress(req, day, key, record.me),
        ...(record.newlyUnlocked.length ? { newlyUnlocked: record.newlyUnlocked } : {})
      });
    } catch {
      return reply(503, { error: "scoring_unavailable" });
    }
  });
  server.on("close", () => {
    clearTimeout(cleanup);
    board.close();
  });
  server.endWatches = updates.changed;
  return server;
}
