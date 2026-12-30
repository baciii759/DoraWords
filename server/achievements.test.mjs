import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { once } from "node:events";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { createApp } from "./http.mjs";
import { ACHIEVEMENTS, ACHIEVEMENT_SERIES, openAchievements } from "./achievements.mjs";
import data from "../data.js";

const NOON = Date.parse("2026-12-29T04:00:00.000Z");

function at(value) {
  return Date.parse(value);
}

function memory(clock = () => NOON) {
  const db = new DatabaseSync(":memory:");
  db.exec(`
    CREATE TABLE players (
      id INTEGER PRIMARY KEY, browser_key TEXT NOT NULL UNIQUE, name TEXT NOT NULL COLLATE NOCASE UNIQUE
    );
    CREATE TABLE attempts (
      day TEXT, player INTEGER, fingerprint TEXT, PRIMARY KEY(day,player,fingerprint)
    );
    CREATE TABLE finishes (
      id INTEGER PRIMARY KEY, day TEXT, player INTEGER, guesses INTEGER, finished INTEGER, UNIQUE(day,player)
    );
    CREATE TABLE daily_practice (
      day TEXT, player INTEGER, guesses INTEGER, wins INTEGER, PRIMARY KEY(day,player)
    );
  `);
  const add = db.prepare("INSERT INTO players(browser_key,name) VALUES(?,?)");
  const ids = new Map();
  const person = (key, name = key) => {
    if (!ids.has(key)) ids.set(key, Number(add.run(key, name).lastInsertRowid));
    return ids.get(key);
  };
  const achievements = openAchievements(db, clock);
  return { db, achievements, person };
}

function items(view) {
  return view.items;
}

function ids(changes) {
  return changes.map(item => item.id);
}

test("achievement catalogue keeps the approved 26 badges and has one icon for every badge", () => {
  assert.equal(ACHIEVEMENTS.length, 26);
  assert.equal(new Set(ACHIEVEMENTS.map(item => item.id)).size, 26);
  assert.equal(new Set(ACHIEVEMENTS.map(item => item.icon)).size, 26);
  assert.equal(ACHIEVEMENTS.reduce((sum, item) => sum + item.points, 0), 830);
  assert.deepEqual(
    ACHIEVEMENT_SERIES.map(series => ACHIEVEMENTS.filter(item => item.series === series.id).length),
    [2, 4, 8, 7, 5]
  );
  for (const rejected of ["报上名来", "初次试探", "换片词海", "抓住了", "再来一局", "词库之外"]) {
    assert.ok(!ACHIEVEMENTS.some(item => item.title === rejected), rejected);
  }
  assert.equal(ACHIEVEMENTS.find(item => item.id === "daily-win").description, "首次在每日一题结算时登上榜单。");
  assert.equal(ACHIEVEMENTS.find(item => item.id === "daily-top-ten").description, "某天结算时进入当日榜单前十。");
  assert.equal(ACHIEVEMENTS.find(item => item.id === "daily-top-three").description, "某天结算时进入当日榜单前三。");
  assert.equal(ACHIEVEMENTS.find(item => item.id === "daily-fastest").description, "某天结算时排名当日第一。");
  assert.equal(ACHIEVEMENTS.find(item => item.id === "never-give-up").description, "单局使用超过 100 次猜测后最终命中。");
  assert.ok(!ACHIEVEMENTS.some(item => item.id === "name-set"));
  assert.equal(ACHIEVEMENTS.filter(item => item.rarity === "common").length, 7);
  assert.equal(ACHIEVEMENTS.filter(item => item.rarity === "advanced").length, 8);
  assert.equal(ACHIEVEMENTS.filter(item => item.rarity === "rare").length, 7);
  assert.equal(ACHIEVEMENTS.filter(item => item.rarity === "legendary").length, 4);
  const source = readFileSync(new URL("../achievement-icons.js", import.meta.url), "utf8");
  for (const item of ACHIEVEMENTS) {
    assert.ok(source.includes('"' + item.icon + '":'), "missing icon " + item.icon);
  }
});

test("public list is flat and locked secret badges reveal no name, icon, points or condition", () => {
  const { achievements, person } = memory();
  person("private");
  const view = achievements.view("private");
  assert.equal(view.items.length, 26);
  assert.equal(view.series, undefined);
  assert.equal(view.rarities, undefined);
  const hidden = view.items.filter(item => item.rarity === "hidden");
  assert.equal(hidden.length, 5);
  for (const item of hidden) {
    assert.equal(item.title, "???");
    assert.equal(item.description, "完成隐藏挑战后揭晓。");
    assert.equal(item.icon, "hidden");
    assert.equal(item.points, null);
    assert.equal(item.unlocked, false);
    assert.match(item.id, /^secret-\d+$/);
  }
  const text = JSON.stringify(view);
  for (const secret of ["夜猫子", "早起的鸟儿", "周末玩家", "十二字挑战", "双线作战", "北京时间", "12 个字"]) {
    assert.ok(!text.includes(secret), secret);
  }
});

test("practice precision tracks unique guesses, long comebacks, low starts and three quick wins", () => {
  const { achievements, person } = memory();
  const player = person("precision");
  const time = Date.parse("2026-12-29T04:00:00.000Z");
  assert.deepEqual(achievements.practiceScored(
    player, "long", "第一次低分", 5, false, time
  ), []);
  // A retry of the same word is not another effective guess.
  assert.deepEqual(achievements.practiceScored(
    player, "long", "第一次低分", 5, false, time
  ), []);
  assert.equal(items(achievements.view("precision")).find(item => item.id === "novice").progress, 1);
  for (let index = 2; index <= 100; index++) {
    achievements.practiceScored(player, "long", "长路" + index, 30, false, time);
  }
  const longWin = achievements.practiceScored(player, "long", "终于命中", 100, true, time);
  assert.ok(ids(longWin).includes("low-return"));
  assert.ok(ids(longWin).includes("never-give-up"));
  assert.ok(!ids(longWin).includes("ten-step"));

  const first = achievements.practiceScored(player, "quick-1", "直接一", 100, true, time);
  assert.deepEqual(
    ids(first).filter(id => ["one-shot", "three-step", "ten-step"].includes(id)).sort(),
    ["one-shot", "ten-step", "three-step"]
  );
  achievements.practiceScored(player, "quick-2", "直接二", 100, true, time);
  const third = achievements.practiceScored(player, "quick-3", "直接三", 100, true, time);
  assert.ok(ids(third).includes("triple-streak"));

  const near = achievements.practiceScored(player, "near", "很接近", 96, false, time);
  assert.deepEqual(ids(near), ["near-miss"]);
  const almost = achievements.practiceScored(player, "near", "就在眼前", 99.2, false, time);
  assert.deepEqual(ids(almost), ["hairline"]);
});

test("never-give-up unlocks only after more than 100 guesses before the final hit", () => {
  const { achievements, person } = memory();
  const time = Date.parse("2026-12-29T04:00:00.000Z");

  const hundredth = person("hundredth");
  for (let index = 1; index <= 99; index++) {
    achievements.practiceScored(hundredth, "at-100", "第" + index + "个", 30, false, time);
  }
  const atHundred = achievements.practiceScored(hundredth, "at-100", "第一百个命中", 100, true, time);
  assert.ok(!ids(atHundred).includes("never-give-up"));

  const hundredFirst = person("hundred-first");
  for (let index = 1; index <= 100; index++) {
    achievements.practiceScored(hundredFirst, "at-101", "第" + index + "个", 30, false, time);
  }
  const atHundredOne = achievements.practiceScored(hundredFirst, "at-101", "第一百零一个命中", 100, true, time);
  assert.ok(ids(atHundredOne).includes("never-give-up"));
});

test("changing a random puzzle mid-round breaks the quick-win streak", () => {
  const { achievements, person } = memory();
  const player = person("replace");
  const time = NOON;
  achievements.practiceScored(player, "one", "甲", 100, true, time);
  achievements.practiceScored(player, "two", "乙", 30, false, time);
  achievements.practiceOpened(player, "three", "two");
  achievements.practiceScored(player, "three", "丙", 100, true, time);
  const progress = items(achievements.view("replace")).find(item => item.id === "triple-streak").progress;
  assert.equal(progress, 1);
});

test("daily achievements cover first appearance, podium ranks, consecutive days and the dual-mode easter egg", () => {
  let currentDay = NOON;
  const { achievements, person } = memory(() => currentDay);
  const player = person("daily");
  const days = ["2026-12-07", "2026-12-08", "2026-12-09", "2026-12-10", "2026-12-11", "2026-12-12", "2026-12-13"];
  const result = (day, rank, exact = true) =>
    achievements.dailyScored(player, day, "每日猜测", exact, true, exact ? rank : null,
      Date.parse(day + "T04:00:00.000Z"), exact ? 100 : 32);
  const firstGuess = result(days[0], null, false);
  assert.deepEqual(ids(firstGuess), ["daily-first"]);
  assert.deepEqual(achievements.dailyScored(
    player, days[0], "每日猜测", false, false, null, Date.parse(days[0] + "T04:00:00.000Z"), 32
  ), []);
  const practiceWin = achievements.practiceScored(
    player, "dual", "随机命中", 100, true, Date.parse(days[0] + "T04:10:00.000Z")
  );
  assert.ok(!ids(practiceWin).includes("double-line"));

  const firstWin = result(days[0], 10);
  assert.ok(ids(firstWin).includes("daily-win"));
  assert.ok(ids(firstWin).includes("daily-top-ten"));
  assert.ok(ids(firstWin).includes("double-line"));
  assert.ok(!ids(firstWin).includes("daily-top-three"));
  const second = result(days[1], 3);
  assert.ok(ids(second).includes("daily-top-three"));
  assert.ok(!ids(second).includes("daily-three"));
  const third = result(days[2], 1);
  assert.ok(ids(third).includes("daily-three"));
  assert.ok(ids(third).includes("daily-fastest"));
  for (let index = 3; index < 7; index++) {
    const changes = result(days[index], 4);
    if (index === 6) assert.ok(ids(changes).includes("daily-seven"));
  }
  const view = achievements.view("daily");
  assert.ok(items(view).find(item => item.id === "daily-seven").unlocked);

  const missed = person("gap");
  achievements.dailyScored(missed, "2026-12-07", "甲", true, true, 4, at("2026-12-07T04:00:00Z"), 100);
  achievements.dailyScored(missed, "2026-12-08", "乙", true, true, 4, at("2026-12-08T04:00:00Z"), 100);
  achievements.dailyScored(missed, "2026-12-10", "丙", true, true, 4, at("2026-12-10T04:00:00Z"), 100);
  currentDay = at("2026-12-10T04:00:00Z");
  assert.equal(items(achievements.view("gap")).find(item => item.id === "daily-three").progress, 1);
});

test("time-based and twelve-character easter eggs use Beijing dates without counting duplicates", () => {
  const { achievements, person } = memory();
  const weekend = person("weekend");
  // 2026-12-26 is Saturday in Beijing; 00:30 is still Friday in UTC.
  const twelve = "一二三四五六七八九十甲乙";
  const changes = achievements.practiceScored(
    weekend, "night", twelve, 40, false, at("2026-12-25T16:30:00.000Z")
  );
  assert.deepEqual(ids(changes).sort(), ["night-owl", "twelve-chars", "weekend-player"]);
  assert.equal(Array.from(twelve).length, 12);

  const early = person("early");
  const morning = achievements.practiceScored(
    early, "dawn", "早安", 40, false, at("2026-12-27T22:30:00.000Z")
  );
  assert.deepEqual(ids(morning), ["early-bird"]);
});

test("cumulative badges unlock at 100, 1000 and 10000 guesses and 10 and 100 random wins", () => {
  const { achievements, person } = memory();
  const player = person("volume");
  const time = Date.parse("2026-12-29T04:00:00.000Z");
  const milestones = new Set();
  for (let index = 0; index < 10000; index++) {
    const changes = achievements.practiceScored(player, "long-volume", "词" + index, 20, false, time);
    for (const item of changes) milestones.add(item.id);
  }
  assert.ok(milestones.has("novice"));
  assert.ok(milestones.has("tempered"));
  assert.ok(milestones.has("ten-thousand"));

  const winner = person("winner");
  const winMilestones = new Set();
  for (let index = 0; index < 100; index++) {
    const changes = achievements.practiceScored(winner, "win-" + index, "直接命中", 100, true, time);
    for (const item of changes) winMilestones.add(item.id);
  }
  assert.ok(winMilestones.has("ten-wins"));
  assert.ok(winMilestones.has("hundred-wins"));
  assert.ok(winMilestones.has("triple-streak"));
});

test("thirty different natural days, nickname changes, seen state and identity isolation persist", async t => {
  const dir = await mkdtemp(join(tmpdir(), "dorawords-achievements-"));
  const file = join(dir, "board.sqlite");
  t.after(() => rm(dir, { recursive: true, force: true }));
  let clock = NOON;
  let db = new DatabaseSync(file);
  db.exec("CREATE TABLE players (id INTEGER PRIMARY KEY, browser_key TEXT UNIQUE, name TEXT UNIQUE)");
  db.exec(`
    CREATE TABLE attempts (day TEXT, player INTEGER, fingerprint TEXT, PRIMARY KEY(day,player,fingerprint));
    CREATE TABLE finishes (
      id INTEGER PRIMARY KEY, day TEXT, player INTEGER, guesses INTEGER, finished INTEGER, UNIQUE(day,player)
    );
    CREATE TABLE daily_practice (
      day TEXT, player INTEGER, guesses INTEGER, wins INTEGER, PRIMARY KEY(day,player)
    );
  `);
  const alice = Number(db.prepare("INSERT INTO players(browser_key,name) VALUES('alice','Alice')").run().lastInsertRowid);
  db.prepare("INSERT INTO players(browser_key,name) VALUES('bob','Bob')").run();
  let achievements = openAchievements(db, () => clock);
  assert.deepEqual(achievements.renamed(alice, clock), []);
  for (let index = 0; index < 30; index++) {
    const day = new Date(Date.UTC(2027, 0, 1 + index)).toISOString().slice(0, 10);
    achievements.dailyScored(alice, day, "不同日期", false, true, null, Date.parse(day + "T04:00:00Z"), 30);
  }
  let aliceView = achievements.view("alice");
  assert.ok(items(aliceView).find(item => item.id === "thirty-days").unlocked);
  assert.ok(aliceView.summary.unseen >= 2);
  assert.ok(items(aliceView).find(item => item.id === "thirty-days" && !item.seen));
  assert.ok(!items(aliceView).some(item => item.id === "name-set"));
  assert.equal(achievements.view("bob").summary.unlocked, 0);
  aliceView = achievements.markSeen("alice");
  assert.equal(aliceView.summary.unseen, 0);
  db.close();

  db = new DatabaseSync(file);
  achievements = openAchievements(db, () => clock);
  aliceView = achievements.view("alice");
  assert.ok(items(aliceView).find(item => item.id === "thirty-days").unlocked);
  assert.equal(aliceView.summary.unseen, 0);
  assert.equal(achievements.view("bob").summary.unlocked, 0);
  db.close();
});

test("upgrade backfills only aggregate achievements from existing finishes without marking them unseen", () => {
  const db = new DatabaseSync(":memory:");
  db.exec(`
    CREATE TABLE players (id INTEGER PRIMARY KEY, browser_key TEXT UNIQUE, name TEXT UNIQUE);
    CREATE TABLE attempts (day TEXT, player INTEGER, fingerprint TEXT, PRIMARY KEY(day,player,fingerprint));
    CREATE TABLE finishes (
      id INTEGER PRIMARY KEY, day TEXT, player INTEGER, guesses INTEGER, finished INTEGER, UNIQUE(day,player)
    );
    CREATE TABLE daily_practice (
      day TEXT, player INTEGER, guesses INTEGER, wins INTEGER, PRIMARY KEY(day,player)
    );
  `);
  const clock = Date.parse("2026-12-10T12:00:00.000Z");
  db.prepare("INSERT INTO players(browser_key,name) VALUES('legacy','旧玩家')").run();
  const finish = db.prepare("INSERT INTO finishes(day,player,guesses,finished) VALUES(?,1,?,?)");
  finish.run("2026-12-08", 20, clock - 200);
  finish.run("2026-12-09", 30, clock - 100);
  finish.run("2026-12-10", 60, clock);
  db.prepare("INSERT INTO daily_practice VALUES('2026-12-10',1,10,10)").run();
  const achievements = openAchievements(db, () => clock);
  const view = achievements.view("legacy");
  assert.ok(items(view).find(item => item.id === "daily-win").unlocked);
  assert.ok(items(view).find(item => item.id === "daily-three").unlocked);
  assert.ok(items(view).find(item => item.id === "ten-wins").unlocked);
  assert.ok(items(view).find(item => item.id === "novice").unlocked);
  assert.equal(view.summary.unseen, 0);
  assert.ok(!items(view).some(item => item.id === "one-shot" && item.unlocked));
  db.close();
});

test("HTTP achievement API isolates players, persists unlocks and never exposes guess text", async t => {
  const dir = await mkdtemp(join(tmpdir(), "dorawords-achievement-http-"));
  const dbPath = join(dir, "board.sqlite");
  const now = NOON;
  const targetId = data.lexicon.findIndex(entry => entry.w === "夏天");
  let server;
  async function start() {
    const score = async ({ word, targetId: id }) => {
      const exact = word === data.lexicon[id].w;
      return { exact, score: exact ? 100 : 32, cosine: exact ? 1 : 0.4 };
    };
    server = createApp(score, { dbPath, now: () => now, pickDaily: () => targetId });
    server.listen(0, "127.0.0.1");
    await once(server, "listening");
    return "http://127.0.0.1:" + server.address().port;
  }
  async function stop() {
    if (server?.listening) await new Promise(resolve => server.close(resolve));
  }
  t.after(async () => {
    await stop();
    await rm(dir, { recursive: true, force: true });
  });
  let base = await start();
  async function player() {
    let cookie = "";
    async function request(path, body) {
      const response = await fetch(base + path, {
        method: body ? "POST" : "GET",
        headers: { ...(cookie ? { cookie } : {}), ...(body ? { "Content-Type": "application/json" } : {}) },
        body: body ? JSON.stringify(body) : undefined
      });
      const issued = response.headers.get("set-cookie");
      if (issued) cookie = issued.split(";")[0];
      assert.equal(response.status, 200, path);
      return response.json();
    }
    return {
      achievements: () => request("/api/achievements"),
      rename: name => request("/api/profile", { name }),
      score: word => request("/api/score", { mode: "daily", date: "2026-12-29", word }),
      read: () => request("/api/achievements/read", {})
    };
  }
  const alice = await player();
  const bob = await player();
  assert.equal((await alice.achievements()).summary.unlocked, 0);
  const renamed = await alice.rename("成就测试员");
  assert.deepEqual(renamed.newlyUnlocked, []);
  assert.equal((await alice.achievements()).summary.unlocked, 0);
  const scored = await alice.score("春天");
  assert.deepEqual(ids(scored.newlyUnlocked), ["daily-first"]);
  const afterRename = await alice.achievements();
  assert.equal(afterRename.summary.unlocked, 1);
  assert.equal(afterRename.summary.unseen, 1);
  assert.equal((await bob.achievements()).summary.unlocked, 0);
  assert.equal((await alice.read()).summary.unseen, 0);
  assert.equal((await alice.read()).summary.unseen, 0);
  await stop();
  base = await start();
  const reopened = await alice.achievements();
  assert.equal(reopened.summary.unlocked, 1);
  assert.ok(items(reopened).find(item => item.id === "daily-first").unlocked);
  assert.ok(!items(reopened).some(item => item.id === "name-set"));

  const rows = new DatabaseSync(dbPath, { readOnly: true });
  const dumped = JSON.stringify([
    rows.prepare("SELECT * FROM player_achievements").all(),
    rows.prepare("SELECT * FROM achievement_days").all(),
    rows.prepare("SELECT * FROM achievement_profiles").all()
  ]);
  rows.close();
  assert.ok(!dumped.includes("春天"));
});

test("historical participation spans all dates, combines modes only on the same day and survives reopening", () => {
  const {db, person} = memory();
  const alice = person("alice"), bob = person("bob");
  for (let i = 0; i < 30; i++) {
    const date = new Date(Date.UTC(2026, 0, i + 1)).toISOString().slice(0, 10);
    db.prepare("INSERT INTO daily_practice VALUES(?,?,4,?)").run(date, alice, Number(i === 0));
  }
  db.exec(`INSERT INTO finishes VALUES(1,'2026-01-01',${alice},5,123),
    (2,'2026-01-02',${bob},2,124);
    INSERT INTO daily_practice VALUES('2026-01-01',${bob},1,1);
    INSERT INTO players VALUES(3,'carol','Carol');
    INSERT INTO attempts VALUES('2026-01-01',3,'fingerprint')`);
  for (let i = 0; i < 2; i++) {
    const a = openAchievements(db, () => NOON);
    const has = (key, id) => a.view(key).items.some(item => item.id === id && item.unlocked);
    assert.ok(has("alice", "thirty-days"));
    assert.ok(has("alice", "double-line"));
    assert.ok(has("alice", "weekend-player"));
    assert.ok(!has("bob", "double-line"));
    assert.ok(has("carol", "daily-first"));
    assert.equal(a.view("alice").summary.unseen, 0);
    assert.equal(db.prepare("SELECT total_guesses FROM achievement_profiles WHERE player=?").get(alice).total_guesses, 125);
  }
  db.close();
});

test("long-win audit separates legacy badges, round evidence and aggregate totals", async () => {
  const { auditNeverGiveUp } = await import("../scripts/audit-never-give-up.mjs");
  const { db, person } = memory();
  const old = person("old"), current = person("current"), other = person("other");
  db.prepare("INSERT INTO player_achievements VALUES(?, 'never-give-up', ?, 1)").run(old, NOON);
  db.exec("DROP TABLE achievement_long_wins");
  assert.equal(auditNeverGiveUp(db).unverified, 1);
  const game = openAchievements(db, () => NOON);
  const play = (player, round, n, win, when) => {
    let changes;
    for (let i = 1; i <= n; i++) {
      const exact = win && i === n;
      changes = game.practiceScored(player, round, String(i), exact ? 100 : 40, exact, when);
    }
    return ids(changes);
  };
  play(other, "a", 51, true, NOON);
  play(other, "b", 100, true, NOON + 86400000);
  play(other, "c", 101, false, NOON + 86400000);
  assert.ok(play(current, "d", 101, true, NOON).includes("never-give-up"));
  assert.deepEqual(auditNeverGiveUp(db), {
    minimum: 101, awarded: 2, verified: 1, unverified: 1, belowMinimum: 0, missingAward: 0
  });
  assert.ok(!play(old, "e", 102, true, NOON + 86400000).includes("never-give-up"));
  assert.equal(auditNeverGiveUp(db).verified, 2);
  const badge = db.prepare("SELECT * FROM player_achievements WHERE player=? AND achievement='never-give-up'").get(old);
  assert.equal(badge.seen, 1);
  assert.equal(badge.unlocked_at, NOON);
  db.prepare("UPDATE achievement_long_wins SET guesses=100 WHERE player=?").run(old);
  db.prepare("DELETE FROM player_achievements WHERE player=?").run(current);
  const anomalies = auditNeverGiveUp(db);
  assert.equal(anomalies.belowMinimum, 1);
  assert.equal(anomalies.missingAward, 1);
  db.close();
});
