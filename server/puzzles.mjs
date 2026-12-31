import { generateKeyPairSync, privateDecrypt, randomInt, randomUUID } from "node:crypto";
import data from "../data.js";

const { lexicon, targets } = data;
const byWord = new Map(lexicon.map((entry, i) => [entry.w, i]));

// Keep the original random pool's tag-based quality filter on the server.
function features(entry) {
  const weights = new Map();
  for (const t of entry.d) weights.set(t, (weights.get(t) || 0) + 0.5);
  for (const t of [...entry.t, entry.w]) weights.set(t, (weights.get(t) || 0) + 1);
  return { weights, norm: Math.sqrt([...weights.values()].reduce((a, w) => a + w * w, 0)) };
}
function affinity(a, b) {
  let dot = 0;
  for (const [term, w] of a.weights) dot += w * (b.weights.get(term) || 0);
  return Math.round(100 * Math.min(1, dot / (a.norm * b.norm * 0.56)) ** 0.78);
}
const tags = lexicon.map(features);
const pool = lexicon.filter((entry, i) => {
  if (entry.d.length < 2 || entry.t.length < 6) return false;
  const scores = tags.map((other, j) => i === j ? 0 : affinity(tags[i], other));
  return scores.some(s => s >= 55) && scores.filter(s => s >= 48).length >= 2;
});

// The suggestion list is the same for every game, and never includes a puzzle word.
export const suggestions = [...new Set(lexicon.flatMap(e => e.t))]
  .filter(w => !byWord.has(w) && /^[\u3400-\u9fffA-Za-z0-9]{1,12}$/.test(w)).sort();

// Legacy unsolved practice games already had their word in localStorage.
// Import once over HTTPS, without putting that word in a JSON request or URL.
let migrationKeys;
export function migrationPublicKey() {
  migrationKeys ??= generateKeyPairSync("rsa", { modulusLength: 2048 });
  return migrationKeys.publicKey.export({format: "jwk"});
}

function readLegacyWord(sealed) {
  if (!migrationKeys || typeof sealed !== "string" || !/^[A-Za-z0-9+/]{342}==$/.test(sealed)) return;
  try {
    const word = privateDecrypt({ key: migrationKeys.privateKey, oaepHash: "sha256" },
      Buffer.from(sealed, "base64")).toString("utf8");
    if (pool.some(entry => entry.w === word)) return word;
  } catch {
    // A key from a previous process is stale. The original save remains available.
  }
}

export function openPuzzles(db, pickDaily, upgradeDay, rollout = () => ({}), hooks = {}) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS daily_puzzles (
      day TEXT PRIMARY KEY, word TEXT NOT NULL
    ) WITHOUT ROWID;
    CREATE TABLE IF NOT EXISTS practice_rounds (
      browser_key TEXT PRIMARY KEY, round_id TEXT NOT NULL,
      word TEXT NOT NULL, recent TEXT NOT NULL, updated INTEGER NOT NULL,
      complete INTEGER NOT NULL DEFAULT 0
    ) WITHOUT ROWID;
    CREATE INDEX IF NOT EXISTS round_updated ON practice_rounds(updated);
    CREATE TABLE IF NOT EXISTS score_versions (
      kind TEXT NOT NULL CHECK(kind IN ('daily','practice')),
      scope TEXT NOT NULL, version TEXT NOT NULL,
      PRIMARY KEY(kind,scope)
    ) WITHOUT ROWID;
    CREATE TRIGGER IF NOT EXISTS remove_expired_score_version AFTER DELETE ON practice_rounds
    BEGIN
      DELETE FROM score_versions WHERE kind='practice' AND scope=OLD.round_id;
    END;
    CREATE TRIGGER IF NOT EXISTS remove_replaced_score_version AFTER UPDATE OF round_id ON practice_rounds
    WHEN NEW.round_id<>OLD.round_id
    BEGIN
      DELETE FROM score_versions WHERE kind='practice' AND scope=OLD.round_id;
    END;
  `);
  // A missing version is always legacy, including puzzles that predate this table.
  const assign = db.prepare("INSERT INTO score_versions(kind,scope,version) VALUES(?,?,?)");
  const requested = config => ["association-v3","association-v4","association-v5"].includes(config?.version)
    ? config.version : "full-v2";
  const getDaily = db.prepare(`
    SELECT d.word,v.version FROM daily_puzzles d
    LEFT JOIN score_versions v ON v.kind='daily' AND v.scope=d.day WHERE d.day=?
  `);
  const saveDaily = db.prepare("INSERT OR IGNORE INTO daily_puzzles (day,word) VALUES(?,?)");
  // Acquire the writer lock before inspecting existing assignments. Never keep a
  // transaction open over an asynchronous inference call or a network response.
  function write(fn) {
    db.exec("BEGIN IMMEDIATE");
    try {
      const result = fn();
      db.exec("COMMIT");
      return result;
    } catch (error) {
      // SQLite may already have rolled back the transaction on a write failure.
      if (db.isTransaction !== false) db.exec("ROLLBACK");
      throw error;
    }
  }
  // Preserve only the cutover day's puzzle if the previous version already accepted guesses.
  // A durable marker prevents the old rotation from being used on subsequent days.
  if (upgradeDay && !pickDaily) {
    db.exec("CREATE TABLE IF NOT EXISTS puzzle_upgrade (id INTEGER PRIMARY KEY CHECK (id=1), day TEXT NOT NULL)");
    write(() => {
      const first = db.prepare("INSERT OR IGNORE INTO puzzle_upgrade(id,day) VALUES(1,?)").run(upgradeDay).changes;
      if (first && !getDaily.get(upgradeDay)) {
        const hasPlay = db.prepare(`
          SELECT EXISTS(SELECT 1 FROM attempts WHERE day=?)
              OR EXISTS(SELECT 1 FROM finishes WHERE day=?) AS played
        `).get(upgradeDay, upgradeDay).played;
        if (hasPlay) {
          const days = Math.max(0, (Date.parse(upgradeDay) - Date.UTC(2026, 0, 1)) / 86400000);
          const priorWord = targets[(days * 31 + 17) % targets.length].w;
          saveDaily.run(upgradeDay, priorWord);
        }
      }
    });
  }
  const previous = db.prepare("SELECT word FROM daily_puzzles WHERE day < ? ORDER BY day DESC LIMIT 30");
  const getRound = db.prepare(`
    SELECT r.*,v.version FROM practice_rounds r
    LEFT JOIN score_versions v ON v.kind='practice' AND v.scope=r.round_id WHERE r.browser_key=?
  `);
  const putRound = db.prepare(`
    INSERT INTO practice_rounds(browser_key,round_id,word,recent,updated) VALUES(?,?,?,?,?)
    ON CONFLICT(browser_key) DO UPDATE SET round_id=excluded.round_id,word=excluded.word,
      recent=excluded.recent,updated=excluded.updated,complete=0
  `);
  const touch = db.prepare(`
    UPDATE practice_rounds SET complete=?,updated=?
    WHERE browser_key=? AND round_id=? AND complete=0
  `);
  const cleanup = db.prepare("DELETE FROM practice_rounds WHERE updated < ?");
  const choose = list => list[randomInt(list.length)];

  function ensureDaily(day, config) {
    const existing = getDaily.get(day);
    if (existing) return existing;
    const used = new Set(previous.all(day).map(row => row.word));
    const choices = targets.filter(t => !used.has(t.w));
    const entry = pickDaily ? lexicon[pickDaily(day)] : choose(choices.length ? choices : targets);
    const inserted = saveDaily.run(day, entry.w).changes;
    const from = config?.dailyFrom;
    if (inserted && typeof from === "string" && /^\d{4}-\d{2}-\d{2}$/.test(from) &&
        Number.isFinite(Date.parse(from)) && new Date(from).toISOString().startsWith(from) && day >= from) {
      assign.run("daily", day, requested(config));
    }
    return getDaily.get(day);
  }

  function dailyForScore(day) {
    const row = getDaily.get(day) ?? write(() => ensureDaily(day, rollout()));
    const targetId = byWord.get(row.word);
    if (targetId === undefined) throw new Error("Daily puzzle missing from lexicon");
    return { targetId, version: row.version };
  }

  function roomWord(day, excluded = []) {
    const daily = (getDaily.get(day) ?? write(() => ensureDaily(day, rollout()))).word;
    const banned = new Set([daily, ...excluded]);
    const choices = pool.filter(entry => !banned.has(entry.w));
    const fallback = choices.length ? choices : pool.filter(entry => !excluded.includes(entry.w));
    return choose(fallback).w;
  }

  function roundForScore(key, id) {
    const row = getRound.get(key);
    if (!row || row.complete || row.round_id !== id) return;
    const targetId = byWord.get(row.word);
    if (targetId !== undefined) return { targetId, version: row.version };
  }

  function practice(key, action, day, timestamp) {
    cleanup.run(timestamp - 30 * 86400000);
    const round = getRound.get(key);
    if (action === "resume" && round && !round.complete && byWord.has(round.word)) {
      return round.round_id;
    }
    const config = rollout();
    const excluded = ensureDaily(day, config).word;
    const recent = round ? JSON.parse(round.recent) : [];
    const choices = pool.filter(entry => entry.w !== excluded && !recent.includes(entry.w));
    const word = choose(choices).w;
    const id = randomUUID();
    putRound.run(key, id, word, JSON.stringify([...recent, word].slice(-24)), timestamp);
    if (config?.practice === true) assign.run("practice", id, requested(config));
    const replaced = action === "new" && round && !round.complete && round.round_id !== id
      ? round.round_id : null;
    hooks.practiceOpened?.(key, id, replaced);
    return id;
  }

  return {
    upgradeDay: pickDaily || !upgradeDay ? upgradeDay : db.prepare("SELECT day FROM puzzle_upgrade WHERE id=1").get()?.day,
    daily: day => dailyForScore(day).targetId,
    dailyForScore,
    existingDaily: date => byWord.get(getDaily.get(date)?.word),
    roomWord,
    roundForScore,
    practice: (key, action, day, timestamp) => write(() => practice(key, action, day, timestamp)),
    migrate(key, sealed, timestamp) {
      const word = readLegacyWord(sealed);
      if (!word) return null;
      return write(() => {
        const current = getRound.get(key);
        if (current) {
          return !current.complete && current.version === null && current.word === word ? current.round_id : null;
        }
        const id = randomUUID();
        putRound.run(key, id, word, JSON.stringify([word]), timestamp);
        return id;
      });
    },
    resolveRound: (key, id) => roundForScore(key, id)?.targetId,
    commitRound(key, id, exact, timestamp, word, score) {
      return write(() => {
        if (touch.run(exact ? 1 : 0, timestamp, key, id).changes !== 1) return false;
        const newlyUnlocked = hooks.practiceScored?.(key, id, word, score, exact, timestamp) ?? [];
        return { newlyUnlocked };
      });
    }
  };
}
