import test from "node:test";
import assert from "node:assert/strict";
import { once } from "node:events";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import data from "../data.js";
import { createApp } from "./http.mjs";

const today = { mode: "daily", date: "2026-12-29", word: "夏天" };
const tomorrow = { mode: "daily", date: "2026-12-30", word: "冬天" };
function pickDaily(day) {
  const puzzle = [today, tomorrow].find(item => item.date === day);
  return data.lexicon.findIndex(entry => entry.w === puzzle.word);
}

async function score({ word, targetId }) {
  const exact = word.toLowerCase() === data.lexicon[targetId].w.toLowerCase();
  return { exact, score: exact ? 100 : 32, cosine: exact ? 1 : 0.4 };
}

async function fixture(t, persistent = false) {
  let clock = Date.parse("2026-12-29T08:00:00.000Z");
  const dir = persistent ? await mkdtemp(join(tmpdir(), "dorawords-")) : null;
  const dbPath = dir ? join(dir, "board.sqlite") : ":memory:";
  let server, base, lastTarget;
  async function stop() {
    if (!server?.listening) return;
    await new Promise((resolve, reject) => server.close(err => err ? reject(err) : resolve()));
  }
  async function restart() {
    await stop();
    server = createApp(guess => {
      lastTarget = data.lexicon[guess.targetId].w;
      return score(guess);
    }, { dbPath, now: () => clock, pickDaily });
    server.listen(0, "127.0.0.1");
    await once(server, "listening");
    base = "http://127.0.0.1:" + server.address().port;
  }
  t.after(async () => {
    await stop();
    if (dir) await rm(dir, { recursive: true, force: true });
  });
  await restart();

  async function player(name) {
    let cookie;
    async function request(path, body, expected = 200, signal) {
      const headers = cookie ? { cookie } : {};
      if (body) headers["Content-Type"] = "application/json";
      const response = await fetch(base + path, {
        method: body ? "POST" : "GET", headers, body: JSON.stringify(body), signal
      });
      const statuses = Array.isArray(expected) ? expected : [expected];
      assert.ok(statuses.includes(response.status),
        path + " expected " + expected + ", received " + response.status);
      const issued = response.headers.get("set-cookie");
      if (!cookie || issued) {
        assert.match(issued, /;\s*HttpOnly\b/i);
        cookie = issued.split(";")[0];
      }
      const text = await response.text();
      assert.doesNotMatch(text, /"(target|targetId|answer|cosine|staffname)"\s*:/i, path);
      assert.ok(!text.includes(today.word) && !text.includes(tomorrow.word), path);
      if (response.ok) return JSON.parse(text);
    }
    const board = () => request("/api/leaderboard");
    const daily = () => request("/api/daily");
    const watch = version => {
      assert.equal(typeof version, "string");
      assert.ok(version.length > 0);
      return request("/api/leaderboard?since=" + encodeURIComponent(version),
        undefined, 200, AbortSignal.timeout(3000));
    };
    const rename = (name, expected) => request("/api/profile", { name }, expected);
    const guess = (payload, expected) => request("/api/score", payload, expected);
    const practice = action => request("/api/practice", { action });
    const initial = await board();
    assert.ok(initial.player.name);
    if (name) assert.equal((await rename(name)).player.name, name);
    return { board, daily, watch, rename, guess, practice };
  }
  return { player, restart, at: iso => { clock = Date.parse(iso); }, lastTarget: () => lastTarget };
}

test("daily wins rank by fewer attempts first, then earlier server completion", async t => {
  const { player, at } = await fixture(t);
  const first = await player("蓝鲸");
  const second = await player("小鹿");
  const last = await player("纸飞机");
  const spectator = await player("观众");
  const miss = { ...today, word: "不可公开的猜词" };
  await first.guess(miss);
  assert.equal((await first.board()).total, 0);
  // The second player spends less time playing but still finishes later.
  at("2026-12-29T08:10:00.000Z");
  const win = await first.guess({
    ...today, guesses: 1, rank: 99, finishedAt: "2000-01-01T00:00:00.000Z"
  });
  assert.equal(win.standing.guesses, 2);
  assert.equal(win.standing.rank, 1);
  assert.equal(win.standing.finishedAt, "2026-12-29T08:10:00.000Z");
  await second.guess(miss);
  at("2026-12-29T08:10:01.000Z");
  await second.guess(today);
  at("2026-12-29T08:10:02.000Z");
  await last.guess(today);

  const board = await first.board();
  assert.equal(board.total, 3);
  assert.deepEqual(board.entries.map(e => [e.rank, e.name, e.guesses, e.mine]), [
    [1, "纸飞机", 1, false], [2, "蓝鲸", 2, true], [3, "小鹿", 2, false]
  ]);
  assert.deepEqual(board.me, board.entries[1]);
  assert.equal((await second.board()).me.rank, 3);
  const publicBoard = await spectator.board();
  assert.equal(publicBoard.me, null);
  assert.ok(publicBoard.entries.every(entry => !entry.mine));
  for (const word of [miss.word, today.word]) {
    assert.ok(!JSON.stringify(publicBoard).includes(word));
  }
});

test("duplicate guesses count once, then the first win locks daily play until Beijing midnight", async t => {
  const { player, at } = await fixture(t);
  const user = await player("小虎");
  const other = await player("小鹿");
  assert.equal((await user.daily()).date, today.date);
  assert.equal((await user.daily()).me, null);
  const miss = { ...today, word: "另一种答案" };
  await Promise.all([user.guess(miss), user.guess(miss)]);
  const { standing } = await user.guess(today);
  assert.equal(standing.guesses, 2);
  at("2026-12-29T09:15:00.000Z");
  await user.guess(today, 409);
  await user.guess({ ...today, word: "通关后的猜测" }, 409);
  assert.deepEqual((await user.daily()).me, standing);
  assert.equal((await other.daily()).me, null);
  const board = await user.board();
  assert.equal(board.total, 1);
  assert.deepEqual(board.me, standing);
  at("2026-12-29T16:00:00.000Z");
  const nextDay = await user.daily();
  assert.equal(nextDay.date, tomorrow.date);
  assert.equal(nextDay.me, null);
  const nextWin = await user.guess(tomorrow);
  assert.equal(nextWin.standing.guesses, 1);
  assert.deepEqual((await user.daily()).me, nextWin.standing);
});

test("practice, client-supplied targets and expired dates do not enter the daily board", async t => {
  const { player, at } = await fixture(t);
  const user = await player("雪豹");
  const { roundId } = await user.practice("resume");
  const targetId = pickDaily(today.date);
  await user.guess({ word: today.word, targetId }, 400);
  await user.guess({ ...today, targetId }, 400);
  await user.guess({ ...today, targetId: null }, 400);
  await user.guess({ mode: "practice", word: today.word, roundId, targetId }, 400);
  const practice = await user.guess({ mode: "practice", word: "练习猜词", roundId });
  assert.deepEqual(practice, { exact: false, score: 32 });
  await user.guess(tomorrow, 409);
  assert.equal((await user.board()).total, 0);
  at("2026-12-29T15:59:59.999Z");
  await user.guess(today);
  assert.equal((await user.board()).me.guesses, 1);
  at("2026-12-29T16:00:00.000Z");
  const next = await user.board();
  assert.equal(next.date, tomorrow.date);
  assert.equal(next.total, 0);
  assert.equal(next.me, null);
  await user.guess(today, 409);
  await user.guess(tomorrow);
  assert.equal((await user.board()).me.guesses, 1);
});

test("renaming preserves identity, blocks duplicate names and survives restart", async t => {
  const { player, restart } = await fixture(t, true);
  const user = await player("玩家007");
  const other = await player("玩家008");
  for (const name of ["", "短", "a".repeat(13), "含 空格", "<script>"]) {
    await user.rename(name, 400);
  }
  await user.rename("玩家008", 409);
  await user.guess({ ...today, word: "通关前一次" });
  await restart();
  const { standing } = await user.guess(today);
  assert.equal(standing.guesses, 2);
  assert.equal(standing.name, "玩家007");
  const updated = await user.rename("Dora小熊2");
  assert.equal(updated.me.name, "Dora小熊2");
  assert.equal(updated.me.finishedAt, standing.finishedAt);
  await restart();
  assert.deepEqual((await user.board()).me, updated.me);
  const board = await other.board();
  assert.equal(board.player.name, "玩家008");
  assert.equal(board.me, null);
  assert.equal(board.entries[0].name, "Dora小熊2");
});

async function assertStillWaiting(...polls) {
  const result = await Promise.race([...polls, delay(60, "waiting")]);
  assert.equal(result, "waiting", "long poll returned without a leaderboard change");
}

test("live updates preserve each viewer's rank and ignore misses and repeated wins", async t => {
  const { player, at } = await fixture(t);
  const winner = await player("月光");
  const challenger = await player("日落");
  const onlooker = await player("看客");
  await winner.guess({ ...today, word: "词库外的猜测" });
  await winner.guess(today);
  const before = await winner.board();
  const watchingWinner = winner.watch(before.version);
  const watchingGuest = onlooker.watch((await onlooker.board()).version);
  await assertStillWaiting(watchingWinner, watchingGuest);
  at("2026-12-29T08:01:00.000Z");
  await winner.guess(today, 409);
  await onlooker.guess({ ...today, word: "尚未命中" });
  assert.equal((await winner.board()).version, before.version);
  await assertStillWaiting(watchingWinner, watchingGuest);

  await challenger.guess(today);
  const [winnerView, guestView] = await Promise.all([watchingWinner, watchingGuest]);
  assert.notEqual(winnerView.version, before.version);
  assert.equal(winnerView.total, 2);
  assert.equal(winnerView.me.rank, 2);
  assert.deepEqual(winnerView.entries.map(e => [e.name, e.mine]), [["日落", false], ["月光", true]]);
  assert.equal(guestView.player.name, "看客");
  assert.equal(guestView.me, null);
  assert.ok(guestView.entries.every(e => !e.mine));
  assert.deepEqual(guestView, await onlooker.board());

  const renameUpdate = onlooker.watch(guestView.version);
  await assertStillWaiting(renameUpdate);
  await challenger.rename("晨光");
  const renamed = await renameUpdate;
  assert.notEqual(renamed.version, guestView.version);
  assert.equal(renamed.entries[0].name, "晨光");
  assert.deepEqual(renamed, await onlooker.board());
});

test("reconnecting with a stale version catches intervening changes and Beijing midnight", async t => {
  const { player, at } = await fixture(t);
  const visitor = await player("观战者");
  const solver = await player("星河");
  const snapshot = await visitor.board();
  // Both writes finish before the browser issues its next long poll.
  await solver.guess(today);
  await solver.rename("夜空");
  const catchup = await visitor.watch(snapshot.version);
  assert.notEqual(catchup.version, snapshot.version);
  assert.equal(catchup.entries[0].name, "夜空");
  assert.deepEqual(catchup, await visitor.board());

  at("2026-12-29T16:00:00.000Z");
  const nextDay = await visitor.watch(catchup.version);
  assert.notEqual(nextDay.version, catchup.version);
  assert.equal(nextDay.date, tomorrow.date);
  assert.deepEqual(nextDay.entries, []);
  assert.deepEqual(nextDay, await visitor.board());
});

test("gateway login is private, optional, and never a public nickname or an authorization key", async t => {
  const server = createApp(score, { now: () => Date.parse("2026-12-29T08:00:00.000Z"), pickDaily });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(() => server.close());
  const base = "http://127.0.0.1:" + server.address().port;
  const headers = { staffname: "exampletester" };
  const self = await fetch(base + "/api/me", { headers });
  assert.equal(self.headers.get("cache-control"), "no-store");
  assert.deepEqual(await self.json(), { rtx: "exampletester" });
  assert.deepEqual(await (await fetch(base + "/api/me?staffname=test")).json(), { rtx: null });
  assert.deepEqual(await (await fetch(base + "/api/me", { headers: { staffname: "one,two" } })).json(), { rtx: null });
  const board = await (await fetch(base + "/api/leaderboard", { headers })).json();
  assert.ok(!JSON.stringify(board).includes("exampletester"));
});

test("two simultaneous winning attempts accept only one, and practice stays playable", async t => {
  const { player } = await fixture(t);
  const user = await player("向日葵");
  const attempts = await Promise.all([user.guess(today, [200, 409]), user.guess(today, [200, 409])]);
  assert.equal(attempts.filter(Boolean).length, 1);
  assert.equal(attempts.find(Boolean).exact, true);
  assert.equal((await user.daily()).me.guesses, 1);
  const { roundId } = await user.practice("new");
  assert.deepEqual(await user.guess({ mode: "practice", roundId, word: "通关后的练习" }),
    { score: 32, exact: false });
  assert.equal((await user.board()).total, 1);
});

test("a daily puzzle never sends the answer, its index or the raw model result", async t => {
  const { player } = await fixture(t);
  const user = await player("小鸟");
  assert.equal((await user.daily()).date, today.date);
  const { newlyUnlocked, ...miss } = await user.guess({ ...today, word: "第一种猜测" });
  assert.deepEqual(miss, { score: 32, exact: false, standing: null });
  assert.deepEqual(newlyUnlocked.map(item => item.id), ["daily-first"]);
  const win = await user.guess(today);
  assert.ok(win.newlyUnlocked.some(item => item.id === "daily-win"));
  assert.equal(win.exact, true);
  assert.equal(win.score, 100);
  const winCore = { ...win };
  delete winCore.newlyUnlocked;
  assert.deepEqual(Object.keys(winCore).sort(), ["exact", "score", "standing"]);
  assert.deepEqual((await user.daily()).me, win.standing);
  await user.guess(today, 409);
});

test("practice IDs are opaque, bound to one browser, and expire on replacement or win", async t => {
  const { player, lastTarget } = await fixture(t);
  const owner = await player("小熊");
  const guest = await player("小羊");
  const original = await owner.practice("resume");
  assert.deepEqual(Object.keys(original), ["roundId"]);
  assert.equal(typeof original.roundId, "string");
  assert.ok(original.roundId.length > 0);
  assert.deepEqual(await owner.practice("resume"), original);
  const stale = { mode: "practice", roundId: original.roundId, word: "场景测试" };
  await guest.guess(stale, 409);
  const next = await owner.practice("new");
  assert.notEqual(next.roundId, original.roundId);
  await owner.guess(stale, 409);
  const current = { ...stale, roundId: next.roundId };
  assert.deepEqual(await owner.guess(current), { score: 32, exact: false });
  // Only the server-side mock scorer has access to the selected answer.
  const answer = lastTarget();
  assert.ok(!next.roundId.includes(answer));
  const won = await owner.guess({ ...current, word: answer });
  assert.equal(won.score, 100);
  assert.equal(won.exact, true);
  assert.ok(won.newlyUnlocked.some(item => item.id === "three-step"));
  await owner.guess(current, 409);
  assert.equal((await owner.board()).total, 0);
});

test("pre-upgrade tabs keep playing on the cutover day without choosing the server's daily answer", async t => {
  let instant = Date.parse("2026-12-29T08:00:00Z");
  const app=createApp(score,{now:()=>instant,pickDaily});
  app.listen(0,"127.0.0.1");
  await once(app,"listening");
  t.after(()=>app.close());
  const base="http://127.0.0.1:"+app.address().port;
  const home=await fetch(base+"/");
  const cookie=home.headers.get("set-cookie").split(";")[0];
  const submit=(body, extra={})=>fetch(base+"/api/score",{
    method:"POST",headers:{"Content-Type":"application/json",cookie,"sec-fetch-site":"same-origin",...extra},
    body:JSON.stringify(body)
  });
  const legacy={word:"词库外测试",targetId:pickDaily(tomorrow.date)};
  const practice=await(await submit(legacy)).json();
  assert.equal(practice.exact,false);
  assert.ok(Number.isFinite(practice.cosine));
  const fake={...today,targetId:legacy.targetId,word:tomorrow.word};
  assert.equal((await submit(fake,{"x-dorawords-client":"4"})).status,400);
  const rejectedGuess=await(await submit(fake)).json();
  assert.equal(rejectedGuess.exact,false);
  const win=await(await submit({...today,targetId:legacy.targetId})).json();
  assert.equal(win.exact,true);
  assert.equal(win.standing.guesses,2);
  assert.equal((await submit({...today,targetId:legacy.targetId})).status,409);
  instant+=86400000;
  const stale=await submit({...tomorrow,targetId:legacy.targetId});
  assert.equal(stale.status,409);
  assert.equal((await stale.json()).error,"day_changed");
  const current=await(await submit(tomorrow,{"x-dorawords-client":"4"})).json();
  assert.equal(current.exact,true);
  assert.ok(!("cosine" in current));
});
