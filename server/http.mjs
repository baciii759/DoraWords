import { createServer } from "node:http";
import { readFileSync } from "node:fs";
import { createAdmin } from "./admin.mjs";
import { createUpdates } from "./updates.mjs";
import { isGuess } from "./scoring.mjs";
import { browserKey, dayAt, openBoard, targetFor } from "./leaderboard.mjs";

const assets = new Map();
for (const [name, type] of Object.entries({
  "index.html": "text/html",
  "styles.css": "text/css",
  "daily.css": "text/css",
  "app.js": "text/javascript",
  "data.js": "text/javascript",
  "leaderboard.js": "text/javascript",
  "THIRD_PARTY_NOTICES.md": "text/plain"
})) {
  assets.set("/" + name, { type, body: readFileSync(new URL("../" + name, import.meta.url)) });
}
assets.set("/", assets.get("/index.html"));

export function createApp(score, { dbPath, now = Date.now, accessFile } = {}) {
  const board = openBoard(dbPath, now());
  const admin = createAdmin({ accessFile, snapshot: board.snapshot, now });
  const updates = createUpdates(now);
  const server = createServer({ requestTimeout: 15000, headersTimeout: 10000 }, async (req, res) => {
    const path = req.url.split("?", 1)[0];
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.setHeader("Cache-Control", "no-store");
    if (admin(req, res, path)) return;
    const reply = (code, payload) => {
      res.writeHead(code, { "Content-Type": "application/json; charset=utf-8" });
      res.end(JSON.stringify(payload));
    };

    if (req.method === "GET" || req.method === "HEAD") {
      if (path === "/healthz") return reply(200, { status: "ready" });
      if (path === "/api/me") {
        // Informational only. Do not use a plaintext forward header as a login credential.
        const login = req.headers.staffname;
        const rtx = typeof login === "string" && /^[a-zA-Z][a-zA-Z0-9._-]{0,63}$/.test(login)
          ? login : null;
        return reply(200, { rtx });
      }
      if (path === "/api/daily" || path === "/api/leaderboard") {
        try {
          const key = browserKey(req, res);
          if (path === "/api/daily") {
            const date = dayAt(now());
            return reply(200, { date, me: board.standing(date, key) });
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
        if (asset.type === "text/html") browserKey(req, res);
        res.writeHead(200, {
          "Content-Type": asset.type + "; charset=utf-8",
          "Content-Length": asset.body.length,
          "Content-Security-Policy": "default-src 'self'; connect-src 'self'; img-src 'self' data:; style-src 'self' 'unsafe-inline'; object-src 'none'; base-uri 'none'"
        });
        return res.end(asset.body);
      }
    }

    if (path !== "/api/score" && path !== "/api/profile") return reply(404, { error: "not_found" });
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
    if (path === "/api/profile") {
      if (typeof guess?.name !== "string" || !/^[\u3400-\u9fffA-Za-z0-9]{2,12}$/.test(guess.name)) {
        return reply(400, { error: "invalid_name" });
      }
      try {
        const updated = board.rename(day, browserKey(req, res), guess.name);
        if (!updated) return reply(409, { error: "name_taken" });
        updates.changed();
        return reply(200, { ...updated, version: updates.version() });
      } catch {
        return reply(503, { error: "board_unavailable" });
      }
    }
    if (!isGuess(guess)) return reply(400, { error: "invalid_guess" });
    const daily = guess.mode === "daily";
    if (daily && (guess.date !== day || guess.targetId !== targetFor(day))) {
      return reply(409, { error: "day_changed", date: day });
    }
    try {
      const key = daily ? browserKey(req, res) : null;
      const locked = me => reply(409, { error: "daily_completed", date: day, me });
      const previous = daily && board.standing(day, key);
      if (previous) return locked(previous);
      const result = await score({ word: guess.word, targetId: guess.targetId });
      if (!daily) {
        // Analytics must not make an otherwise successful practice guess fail.
        try {
          board.recordPractice(now(), result.exact);
        } catch {
          console.warn("Practice counter unavailable");
        }
        return reply(200, result);
      }
      const timestamp = now();
      if (dayAt(timestamp) !== day) return reply(409, { error: "day_changed", date: dayAt(timestamp) });
      // A second tab can finish while inference is in progress. Check again in the transaction.
      const record = board.record(day, key, guess.word, result.exact, timestamp);
      if (record.locked) return locked(record.me);
      if (record.me) updates.changed();
      return reply(200, { ...result, standing: record.me });
    } catch {
      return reply(503, { error: "scoring_unavailable" });
    }
  });
  server.on("close", () => board.close());
  server.endWatches = updates.changed;
  return server;
}
