import test from "node:test";
import assert from "node:assert/strict";
import { once } from "node:events";
import { createHash, randomBytes } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import data from "../data.js";
import { createApp } from "./http.mjs";
import { dayAt } from "./leaderboard.mjs";

const before = "2026-12-30";
const from = "2026-12-31";
const enabled = { practice: true, dailyFrom: from };
const disabled = { practice: false, dailyFrom: null };
const legacy = 21.12;
const full = 83.45;
const answer = day => day === before ? "夏天" : day === from ? "冬天" : "春天";
const pickDaily = day => data.lexicon.findIndex(entry => entry.w === answer(day));
const scorer = value => async ({ word, targetId }) => {
  const exact = data.lexicon[targetId].w === word;
  return { exact, score: exact ? 100 : value, cosine: exact ? 1 : value / 100 };
};

async function fixture(t) {
  const dir = await mkdtemp(join(tmpdir(), "dorawords-versions-"));
  const dbPath = join(dir, "test.sqlite");
  let clock = Date.parse("2026-12-30T08:00:00Z");
  let config = enabled;
  let server, base;
  async function stop() {
    if (server?.listening) await new Promise(resolve => server.close(resolve));
  }
  t.after(async () => {
    await stop();
    await rm(dir, { recursive: true, force: true });
  });
  async function start(withFull = true) {
    await stop();
    const options = { dbPath, now: () => clock, pickDaily };
    if (withFull) Object.assign(options, { fullScore: scorer(full), rollout: () => config });
    server = createApp(scorer(legacy), options);
    server.listen(0, "127.0.0.1");
    await once(server, "listening");
    base = "http://127.0.0.1:" + server.address().port;
  }

  function browser(staffname, token = randomBytes(32).toString("hex")) {
    const cookie = "dw_player=" + token;
    async function request(path, body, { oldTab = false, status = 200 } = {}) {
      const headers = { cookie, "sec-fetch-site": "same-origin" };
      if (staffname) headers.staffname = staffname;
      if (body) headers["content-type"] = "application/json";
      if (body && !oldTab) headers["x-dorawords-client"] = "4";
      const response = await fetch(base + path, {
        method: body ? "POST" : "GET", headers, body: JSON.stringify(body)
      });
      assert.equal(response.status, status, path);
      const result = await response.json();
      if (!oldTab) assert.doesNotMatch(JSON.stringify(result), /"(targetId|target|cosine|staffname)":/);
      return result;
    }
    return {
      board: () => request("/api/leaderboard"),
      progress: () => request("/api/daily"),
      daily: (word, status) => request("/api/score", { mode: "daily", date: dayAt(clock), word }, { status }),
      round: async action => (await request("/api/practice", { action })).roundId,
      practice: (roundId, word, status) => request("/api/score", { mode: "practice", roundId, word }, { status }),
      oldTab: (body, status) => request("/api/score", body, { oldTab: true, status })
    };
  }
  return {
    dbPath, start, browser,
    at: iso => { clock = Date.parse(iso); },
    configure: next => { config = next; }
  };
}

test("upgrade and account resume preserve existing practice, daily attempts and completed ranks", async t => {
  const { start, browser, at } = await fixture(t);
  await start(false);
  const first = browser("syntheticplayer");
  const winner = browser("syntheticwinner");
  const oldRound = await first.round("resume");
  assert.equal((await first.practice(oldRound, "第一种尝试")).score, legacy);
  assert.equal((await first.daily("第一种尝试")).score, legacy);
  const { standing } = await winner.daily(answer(before));
  assert.equal(standing.rank, 1);
  const previous = await first.board();

  await start();
  const second = browser("syntheticplayer"); // A new cookie for the same gateway account.
  assert.equal(await second.round("resume"), oldRound);
  assert.equal((await second.practice(oldRound, "第二种尝试")).score, legacy);
  assert.equal((await second.progress()).guesses, 1);
  assert.deepEqual((await browser("syntheticwinner").progress()).me, standing);
  await winner.daily(answer(before), 409);
  const nextRound = await second.round("new");
  assert.notEqual(nextRound, oldRound);
  assert.equal((await first.practice(nextRound, "第三种尝试")).score, full);
  await first.practice(oldRound, "已替换", 409);
  assert.equal((await second.daily("第二种尝试")).score, legacy);
  assert.deepEqual((await first.board()).entries, previous.entries);
  assert.equal((await first.daily(answer(before))).standing.guesses, 3);

  at("2026-12-30T15:59:59.999Z");
  const fresh = browser("syntheticfresh");
  assert.equal((await fresh.daily("跨日对照")).score, legacy);
  at("2026-12-30T16:00:00.000Z");
  assert.equal((await first.board()).total, 0);
  assert.equal((await fresh.daily("跨日对照")).score, full);
  const nextWin = await first.daily(answer(from));
  assert.equal(nextWin.standing.guesses, 1);
  assert.deepEqual((await second.progress()).me, nextWin.standing);
});

test("rollback affects future assignments only, even across restarts and multiple browsers", async t => {
  const { start, browser, at, configure } = await fixture(t);
  at("2026-12-30T16:00:00.000Z");
  await start();
  const phone = browser("syntheticmobile");
  const desktop = browser("syntheticmobile");
  const active = await phone.round("resume");
  assert.equal((await phone.practice(active, "旧设备")).score, full);
  assert.equal((await phone.daily("旧设备")).score, full);
  configure(disabled);
  assert.equal((await desktop.practice(active, "新设备")).score, full);
  assert.equal((await desktop.daily("新设备")).score, full);
  // A new participant still gets the existing shared daily puzzle.
  const late = browser("syntheticlate");
  assert.equal((await late.daily("同日首次参与")).score, full);
  const fallback = await late.round("new");
  assert.equal((await late.practice(fallback, "新开随机题")).score, legacy);
  await start();
  assert.equal(await desktop.round("resume"), active);
  assert.equal((await desktop.practice(active, "重启续玩")).score, full);
  assert.equal((await phone.daily("重启续玩")).score, full);
  assert.equal((await phone.daily(answer(from))).standing.guesses, 4);
  const replacement = await phone.round("new");
  assert.equal((await desktop.practice(replacement, "换题后")).score, legacy);
  at("2026-12-31T16:00:00.000Z");
  assert.equal((await desktop.daily("次日首次提交")).score, legacy);
  configure(enabled);
  assert.equal((await phone.daily("同日再次提交")).score, legacy);
  assert.equal((await desktop.practice(replacement, "重新开启")).score, legacy);
});

test("old protocol keeps legacy scoring and cosine without replacing a full practice round", async t => {
  const { start, browser, at } = await fixture(t);
  await start();
  const user = browser();
  const current = await user.round("new");
  assert.equal((await user.practice(current, "新标签页")).score, full);
  const body = { word: "旧标签页", targetId: pickDaily(from) };
  const old = await user.oldTab(body);
  assert.deepEqual(old, { exact: false, score: legacy, cosine: legacy / 100 });
  const oldDaily = await user.oldTab({ ...body, date: before, mode: "daily" });
  assert.equal(oldDaily.score, legacy);
  assert.equal(oldDaily.cosine, legacy / 100);
  assert.equal(await user.round("resume"), current);
  assert.equal((await user.practice(current, "新标签页续玩")).score, full);
  assert.equal((await user.board()).total, 0);
  at("2026-12-30T16:00:00.000Z");
  const expired = await user.oldTab({ ...body, date: from, mode: "daily" }, 409);
  assert.equal(expired.error, "day_changed");
  assert.equal((await user.daily("次日新标签页")).score, full);
});

test("pre-version SQLite puzzle rows stay legacy even on an enabled date", async t => {
  const { dbPath, start, browser, at } = await fixture(t);
  const token = randomBytes(32).toString("hex");
  const key = createHash("sha256").update(token).digest("hex");
  const oldRound = "fc249c68-e106-4bd6-b545-49c584b20673";
  const db = new DatabaseSync(dbPath);
  try {
    db.exec(`
      CREATE TABLE daily_puzzles(day TEXT PRIMARY KEY, word TEXT NOT NULL) WITHOUT ROWID;
      CREATE TABLE practice_rounds(
        browser_key TEXT PRIMARY KEY, round_id TEXT NOT NULL, word TEXT NOT NULL,
        recent TEXT NOT NULL, updated INTEGER NOT NULL, complete INTEGER NOT NULL DEFAULT 0
      ) WITHOUT ROWID;
    `);
    db.prepare("INSERT INTO daily_puzzles VALUES (?,?)").run(from, "夏天");
    db.prepare("INSERT INTO practice_rounds VALUES (?,?,?,?,?,0)").run(
      key, oldRound, "春天", JSON.stringify(["春天"]), Date.parse("2026-12-30T15:00:00Z")
    );
  } finally {
    db.close();
  }
  at("2026-12-30T16:00:00.000Z");
  await start();
  const user = browser(null, token);
  assert.equal((await user.daily("延续原题")).score, legacy);
  assert.equal((await user.daily("夏天")).exact, true);
  assert.equal(await user.round("resume"), oldRound);
  assert.equal((await user.practice(oldRound, "延续原局")).score, legacy);
  assert.equal((await user.practice(oldRound, "春天")).exact, true);
  const newRound = await user.round("new");
  assert.equal((await user.practice(newRound, "新随机题")).score, full);
});
