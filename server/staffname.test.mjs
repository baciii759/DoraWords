import test from "node:test";
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { once } from "node:events";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import data from "../data.js";
import { createApp } from "./http.mjs";
import { DatabaseSync } from "node:sqlite";
import { dayAt, openBoard } from "./leaderboard.mjs";

const clock = Date.parse("2026-12-29T08:00:00Z");
const date = dayAt(clock);
const pickDaily = () => data.lexicon.findIndex(entry => entry.w === "熊猫");
const win = { mode: "daily", date, word: "熊猫" };
const miss = { ...win, word: "没有猜中的测试词" };
const actor = "testplayer001";
const viewer = "testviewer002";
const spoof = "testfake003";

async function fixture(t) {
  const dir = await mkdtemp(join(tmpdir(), "dorawords-staff-"));
  const accessFile = join(dir, "access.json");
  const login = "testadmin" + randomBytes(5).toString("hex");
  await writeFile(accessFile, JSON.stringify({ login }));
  const app = createApp(async ({ word, targetId }) => {
    const exact = data.lexicon[targetId].w === word;
    return { exact, score: exact ? 100 : 32, cosine: exact ? 1 : 0.4 };
  }, { accessFile, dbPath: ":memory:", now: () => clock, pickDaily });
  t.after(async () => {
    await new Promise(resolve => app.close(resolve));
    await rm(dir, { recursive: true, force: true });
  });
  app.listen(0, "127.0.0.1");
  await once(app, "listening");
  const base = "http://127.0.0.1:" + app.address().port;
  async function overview() {
    const response = await fetch(base + "/api/admin/overview", {
      headers: { staffname: login }
    });
    assert.equal(response.status, 200);
    return response.json();
  }
  function browser() {
    let cookie;
    return async (path, { body, staffname, status = 200 } = {}) => {
      const headers = {};
      if (cookie) headers.cookie = cookie;
      if (staffname) headers.staffname = staffname;
      if (body) headers["Content-Type"] = "application/json";
      const res = await fetch(base + path, {
        headers, method: body ? "POST" : "GET", body: JSON.stringify(body)
      });
      assert.equal(res.status, status, path);
      const issued = res.headers.get("set-cookie");
      if (issued) {
        assert.match(issued, /^dw_player=[a-f0-9]{64};/);
        cookie = issued.split(";")[0];
      }
      if (staffname) assert.equal(issued, null);
      else assert.ok(cookie);
      const json = await res.json();
      const text = JSON.stringify(json);
      assert.doesNotMatch(text, /staffname|targetId|cosine|熊猫/i, path);
      for (const value of [actor, viewer, spoof, login]) assert.ok(!text.includes(value), path);
      return json;
    };
  }
  return { overview, browser, base };
}

test("daily staff identity is private through guesses, victory and public nickname changes", async t => {
  const { overview, browser } = await fixture(t);
  const player = browser();
  const guest = browser();
  await player("/api/daily");
  await guest("/api/leaderboard", { staffname: viewer });
  await guest("/api/daily", { staffname: viewer });
  assert.equal((await overview()).days.at(-1).players, 0);
  await player("/api/score", { staffname: actor, body: miss });
  const before = await overview();
  assert.equal(before.participants.length, 1);
  assert.equal(before.participants[0].staffname, actor);
  assert.equal(before.participants[0].rank, null);
  const result = await player("/api/score", { staffname: actor, body: win });
  assert.equal(result.standing.rank, 1);
  assert.equal((await overview()).participants[0].staffname, actor);
  const name = "摘星人";
  await player("/api/profile", { staffname: actor, body: { name } });
  assert.equal((await player("/api/daily", { staffname: actor })).me.name, name);
  await player("/api/score", { staffname: actor, body: win, status: 409 });
  const board = await guest("/api/leaderboard", { staffname: viewer });
  assert.equal(board.entries[0].name, name);
  assert.equal(board.me, null);
  const after = await overview();
  assert.equal(after.days.at(-1).players, 1);
  assert.equal(after.participants.length, 1);
  assert.equal(after.participants[0].name, name);
  assert.equal(after.participants[0].staffname, actor);
  assert.equal(after.participants[0].guesses, 2);
  assert.equal(after.participants[0].rank, 1);
});

test("body and query values cannot set staffname or transfer an anonymous win", async t => {
  const { overview, browser } = await fixture(t);
  const player = browser();
  await player("/api/daily?staffname=" + spoof);
  await player("/api/profile", { body: { name: "雪松", staffname: spoof } });
  await player("/api/score?staffname=" + spoof, { body: { ...miss, staffname: spoof } });
  const pending = (await overview()).participants[0];
  assert.equal(pending.staffname, null);
  await player("/api/score", { body: win });
  const anonymous = (await overview()).participants[0];
  assert.equal(anonymous.staffname, null);
  assert.equal(anonymous.rank, 1);
  assert.equal((await player("/api/daily", { staffname: actor })).me, null);
  const report = await overview();
  assert.deepEqual(report.participants, [anonymous]);
  assert.equal(report.days.at(-1).players, 1);
  assert.equal(report.days.at(-1).guesses, 2);
});

test("logging in does not claim unfinished anonymous attempts", async t => {
  const { overview, browser } = await fixture(t);
  const player = browser();
  const spectator = browser();
  await player("/api/daily");
  await player("/api/score", { body: miss });
  await spectator("/api/daily", { staffname: viewer });
  const before = await overview();
  assert.equal(before.participants.length, 1);
  assert.equal(before.participants[0].staffname, null);
  await player("/api/daily", { staffname: actor });
  const after = await overview();
  assert.deepEqual(after.participants, before.participants);
  assert.deepEqual(after.days, before.days);
});

test("practice captures gateway login only in private day detail, even if the player submits a different name", async t => {
  const { overview, browser } = await fixture(t);
  const player = browser();
  const { roundId } = await player("/api/practice", { staffname: actor, body: { action: "resume" } });
  assert.equal((await overview()).practiceParticipants.length, 0);
  await player("/api/score", { staffname: actor, body: { mode: "practice", roundId, word: "词库以外", staffname: spoof } });
  const report = await overview();
  assert.equal(report.participants.length, 0);
  assert.equal(report.practiceParticipants.length, 1);
  assert.equal(report.practiceParticipants[0].staffname, actor);
  assert.equal(report.practiceParticipants[0].guesses, 1);
  await player("/api/leaderboard", { staffname: actor });
  await player("/api/daily", { staffname: actor });
  await player("/api/leaderboard", { staffname: viewer });
  assert.equal((await overview()).practiceParticipants[0].staffname, actor);
});

test("repeated rapid attempts are throttled without counting failed requests", async t => {
  const { overview, browser } = await fixture(t);
  const player = browser();
  for (let i = 0; i < 10; i++) await player("/api/score", { body: {...miss,word:"测试"+i} });
  await player("/api/score", { body: {...miss,word:"未计入"},status:429 });
  assert.equal((await overview()).participants[0].guesses,10);
});

test("eight fresh browsers share one daily player, nickname, rank and retry limit", async t => {
  const { browser, overview } = await fixture(t);
  await browser()("/api/profile", { staffname: actor, body: { name: "向日葵" } });
  for (let i = 0; i < 8; i++) {
    await browser()("/api/score", { staffname: actor, body: { ...miss, word: "测试" + i } });
  }
  const before = await overview();
  assert.equal(before.profileCount, 1);
  assert.equal(before.days.at(-1).players, 1);
  assert.equal(before.participants[0].guesses, 8);
  assert.equal((await browser()("/api/daily", { staffname: actor })).guesses, 8);
  await browser()("/api/score", { staffname: actor, body: { ...miss, word: "测试0" } });
  const { standing } = await browser()("/api/score", { staffname: actor, body: win });
  assert.equal(standing.guesses, 9);
  assert.equal(standing.name, "向日葵");
  assert.deepEqual((await browser()("/api/daily", { staffname: actor })).me, standing);
  await browser()("/api/score", { staffname: actor, body: win, status: 429 });
  assert.equal((await overview()).days.at(-1).finished, 1);
});

test("same cookie cannot transfer a win or practice round between accounts", async t => {
  const { browser, overview } = await fixture(t);
  const same = browser();
  await same("/api/daily"); // Start with a shared guest cookie.
  const resume = { action: "resume" };
  const round = await same("/api/practice", { staffname: actor, body: resume });
  assert.deepEqual(await browser()("/api/practice", { staffname: actor, body: resume }), round);
  assert.notDeepEqual(await same("/api/practice", { staffname: viewer, body: resume }), round);
  await same("/api/score", { staffname: actor, body: win });
  assert.equal((await same("/api/daily", { staffname: viewer })).me, null);
  assert.equal((await same("/api/daily")).me, null);
  await same("/api/score", { staffname: viewer, body: miss });
  await browser()("/api/score", { staffname: actor, body: miss, status: 409 });
  const report = await overview();
  assert.deepEqual(report.participants.map(p => p.staffname), [actor, viewer]);
  assert.equal(report.days.at(-1).players, 2);
});

test("local save namespace is stable and private per account", async t => {
  const { base } = await fixture(t);
  async function scope(staffname) {
    const res = await fetch(base + "/", { headers: { staffname } });
    const html = await res.text();
    assert.ok(!html.includes(staffname));
    return html.match(/data-save-id="([0-9a-f]{32})"/)?.[1];
  }
  const id = await scope(actor);
  assert.ok(id);
  assert.equal(await scope(actor), id);
  assert.notEqual(await scope(viewer), id);
  assert.equal(await scope("one,two"), undefined);
});

test("upgrade merges only labeled players, preserves best wins, retries, practice totals and restarts", async t => {
  const dir = await mkdtemp(join(tmpdir(), "dorawords-upgrade-"));
  const file = join(dir, "board.sqlite");
  let board = openBoard(file, clock, pickDaily);
  t.after(async () => {
    board.close();
    await rm(dir, { recursive: true, force: true });
  });
  for (let i = 0; i < 6; i++) {
    const key = "old" + i;
    board.record(date, key, "词" + i, false, clock);
    if (i === 2) board.record(date, key, "额外", false, clock);
    if (i === 2 || i === 3) board.record(date, key, "答案", true, clock + i);
    if (i < 2) board.recordPractice(clock, i === 0, board.playerId(key));
    if (i < 5) board.captureStaff(date, key, i < 2 ? actor : viewer);
  }
  const round = board.puzzles.practice("old0", "resume", date, clock);
  board.close();
  // Simulate the previous schema, before the first startup with account keys.
  const db = new DatabaseSync(file);
  db.exec("DROP TABLE identity_seed");
  db.close();
  board = openBoard(file, clock, pickDaily);
  const key = board.staffKey(actor);
  const saved = board.staffKey(viewer);
  assert.equal(board.puzzles.practice(key, "resume", date, clock), round);
  assert.equal(board.standing(date, saved).guesses, 2);
  assert.equal(board.standing(date, "old3"), null);
  assert.equal(board.list(date, key).total, 1);
  board.record(date, key, "词1", false, clock);
  const report = board.snapshot(clock);
  assert.equal(report.participants.length, 3);
  assert.equal(report.days.at(-1).players, 3);
  assert.equal(report.days.at(-1).guesses, 5);
  assert.equal(report.practiceParticipants.length, 1);
  assert.equal(report.practiceParticipants[0].guesses, 2);
  assert.equal(report.practiceParticipants[0].wins, 1);
  assert.equal(report.days.at(-1).practiceGuesses, 2);
  board.close();
  board = openBoard(file, clock, pickDaily);
  assert.equal(board.staffKey(actor), key);
  assert.deepEqual(board.snapshot(clock), report);
  assert.equal(board.record(date, key, "答案", true, clock + 5).me.guesses, 3);
  assert.equal(board.snapshot(clock).days.at(-1).players, 3);
  assert.equal(board.snapshot(clock + 86400000).participants.length, 0);
  assert.equal(board.list(date, key).me.guesses, 3);
});
