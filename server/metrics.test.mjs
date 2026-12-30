import test from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { openMetrics } from "./metrics.mjs";

const today = "2026-12-29";
const now = Date.parse("2026-12-29T15:59:59.000Z");
const midnight = now + 1000;

function fixture(t) {
  const db = new DatabaseSync(":memory:");
  t.after(() => db.close());
  db.exec(`
    CREATE TABLE players(id INTEGER PRIMARY KEY, browser_key TEXT, name TEXT);
    CREATE TABLE attempts(day TEXT, player INTEGER, fingerprint TEXT,
      PRIMARY KEY(day, player, fingerprint)) WITHOUT ROWID;
    CREATE TABLE finishes(id INTEGER PRIMARY KEY, day TEXT, player INTEGER,
      guesses INTEGER, finished INTEGER, UNIQUE(day,player));
    INSERT INTO players VALUES
      (1,'key1','红茶'),(2,'key2','咖啡'),(3,'key3','甜橙'),(4,'key4','芒果'),
      (5,'key5','小鱼'),(6,'key6','旁观者');
  `);
  const add = db.prepare("INSERT OR IGNORE INTO attempts VALUES(?,?,?)");
  const win = db.prepare(`
    INSERT INTO finishes(day,player,guesses,finished)
    SELECT day,player,count(*),? FROM attempts WHERE day=? AND player=? GROUP BY day,player
  `);
  const clear = db.prepare("DELETE FROM attempts WHERE day=? AND player=?");
  return {
    db,
    guesses(player, count, day = today) {
      for (let i = 0; i < count; i++) add.run(day, player, "fingerprint" + i);
    },
    finish(player, time, day = today) {
      win.run(time, day, player);
      clear.run(day, player);
    }
  };
}

test("only daily submitters participate, ranked winners precede unfinished players", t => {
  const { db, guesses, finish } = fixture(t);
  const metrics = openMetrics(db, now - 5000);
  assert.equal(metrics.snapshot(now).profileCount, 6);
  assert.equal(metrics.snapshot(now).days.at(-1).players, 0);
  guesses(1, 2);
  guesses(1, 2); // Duplicate fingerprints.
  guesses(2, 2);
  guesses(3, 1);
  guesses(4, 2);
  guesses(5, 4);
  finish(2, now - 2000);
  finish(1, now - 2000); // Same time and count: break ties by finish ID.
  finish(3, now);
  const report = metrics.snapshot(now);
  assert.equal(report.date, today);
  assert.equal(report.generatedAt, new Date(now).toISOString());
  assert.equal(report.days.length, 30);
  assert.equal(report.days[0].date, "2026-11-30");
  assert.deepEqual(report.days.at(-1), {
    date: today, players: 5, finished: 3, guesses: 11, practiceGuesses: 0, practiceWins: 0
  });
  assert.deepEqual(report.participants, [
    { name: "甜橙", staffname: null, guesses: 1, finishedAt: new Date(now).toISOString(), rank: 1 },
    { name: "咖啡", staffname: null, guesses: 2, finishedAt: new Date(now - 2000).toISOString(), rank: 2 },
    { name: "红茶", staffname: null, guesses: 2, finishedAt: new Date(now - 2000).toISOString(), rank: 3 },
    { name: "小鱼", staffname: null, guesses: 4, finishedAt: null, rank: null },
    { name: "芒果", staffname: null, guesses: 2, finishedAt: null, rank: null }
  ]);
  assert.doesNotMatch(JSON.stringify(report), /key[1-6]|fingerprint|旁观者/);
});

test("daily logins backfill existing attempts and wins without creating profiles or changing totals", t => {
  const { db, guesses, finish } = fixture(t);
  guesses(1, 3);
  guesses(2, 1);
  finish(2, now);
  const metrics = openMetrics(db, now);
  const before = metrics.snapshot(now);
  const login = (key, name) => metrics.captureStaff(today, key, name);
  for (const bad of [null, undefined, ["test"], "a".repeat(65), "a,b", "a b", "123", ""]) {
    assert.equal(login("key1", bad), false);
  }
  assert.equal(login("key6", "testViewer"), false);
  assert.equal(login("absent", "testUnknown"), false);
  assert.deepEqual(metrics.snapshot(now), before);
  assert.equal(login("key1", "test-One.1"), true);
  assert.equal(login("key1", "test-One.1"), false);
  assert.equal(login("key2", "test_Two"), true);
  assert.equal(login("key1", undefined), false);
  const after = metrics.snapshot(now);
  assert.deepEqual(after, {
    ...before, participants: [
      { ...before.participants[0], staffname: "test_Two" },
      { ...before.participants[1], staffname: "test-One.1" }
    ]
  });
  assert.equal(db.prepare("SELECT count(*) AS n FROM daily_staff").get().n, 2);
  assert.doesNotMatch(JSON.stringify(after.days), /test-One|test_Two|staffname/);
  finish(1, now);
  db.exec("UPDATE players SET name='茶杯' WHERE id=1");
  const reopened = openMetrics(db, now);
  assert.deepEqual(reopened.snapshot(now).participants[1], {
    name: "茶杯", staffname: "test-One.1", guesses: 3, finishedAt: new Date(now).toISOString(), rank: 2
  });
});

test("a browser with conflicting logins stays unattributed until the next Beijing day", t => {
  const { db, guesses } = fixture(t);
  const metrics = openMetrics(db, now);
  guesses(1, 1);
  metrics.captureStaff(today, "key1", "testOne");
  metrics.captureStaff(today, "key1", "testTwo");
  assert.equal(metrics.snapshot(now).participants[0].staffname, null);
  const reopened = openMetrics(db, now);
  for (const name of ["testOne", "testTwo", "testThree"]) {
    reopened.captureStaff(today, "key1", name);
    assert.equal(reopened.snapshot(now).participants[0].staffname, null);
  }
  const tomorrow = "2026-12-30";
  reopened.purgeStaff(tomorrow);
  assert.equal(db.prepare("SELECT count(*) AS n FROM daily_staff").get().n, 0);
  assert.equal(reopened.captureStaff(today, "key1", "testLate"), false);
  assert.equal(reopened.captureStaff(tomorrow, "key1", "testTwo"), false);
  guesses(1, 1, tomorrow);
  assert.equal(reopened.snapshot(midnight).participants[0].staffname, null);
  reopened.captureStaff(tomorrow, "key1", "testTwo");
  assert.equal(reopened.snapshot(midnight).participants[0].staffname, "testTwo");
});

test("staff associations expire on rollover even if the browser never plays again", t => {
  const { db, guesses, finish } = fixture(t);
  const metrics = openMetrics(db, now);
  guesses(1, 2);
  guesses(2, 1);
  finish(1, now);
  const count = db.prepare("SELECT count(*) AS n FROM daily_staff");
  metrics.captureStaff(today, "key1", "testFinish");
  metrics.captureStaff(today, "key2", "testPlaying");
  assert.equal(count.get().n, 2);
  const before = metrics.snapshot(midnight - 1);
  const after = metrics.snapshot(midnight);
  assert.equal(count.get().n, 0);
  assert.deepEqual(after.days.at(-2), before.days.at(-1));
  assert.doesNotMatch(JSON.stringify(after), /testFinish|testPlaying/);
  db.exec("INSERT INTO daily_staff VALUES('2026-12-29',1,'testRestart')");
  openMetrics(db, midnight);
  assert.equal(count.get().n, 0);
});

test("migration preserves totals after rollover, cleanup rollback and reopening", t => {
  const { db, guesses, finish } = fixture(t);
  guesses(1, 2, "2026-12-26");
  finish(1, now - 3 * 86400000, "2026-12-26");
  guesses(2, 4);
  guesses(3, 2);
  guesses(4, 3);
  finish(4, now - 100);
  const metrics = openMetrics(db, now);
  const initial = metrics.snapshot(now);
  assert.deepEqual(initial.days.at(-4), {
    date: "2026-12-26", players: null, finished: 1, guesses: null, practiceGuesses: null, practiceWins: null
  });
  assert.deepEqual(initial.days.at(-1), {
    date: today, players: 3, finished: 1, guesses: 9, practiceGuesses: 0, practiceWins: 0
  });
  db.exec("BEGIN; DELETE FROM attempts WHERE day<'2026-12-30'; ROLLBACK");
  assert.deepEqual(metrics.snapshot(now), initial);
  db.exec("DELETE FROM attempts WHERE day<'2026-12-30'");
  const reopened = openMetrics(db, midnight);
  const next = reopened.snapshot(midnight);
  assert.deepEqual(next.days.at(-2), initial.days.at(-1));
  assert.deepEqual(next.participants, []);
  assert.deepEqual(next.days.at(-1), {
    date: "2026-12-30", players: 0, finished: 0, guesses: 0, practiceGuesses: 0, practiceWins: 0
  });
  guesses(3, 1, next.date);
  finish(3, midnight, next.date);
  assert.equal(reopened.snapshot(midnight).days.at(-1).players, 1);
  assert.deepEqual(reopened.snapshot(midnight).days.at(-2), initial.days.at(-1));
});

test("practice counts only requests and wins, split at Beijing midnight", t => {
  const { db } = fixture(t);
  const metrics = openMetrics(db, now);
  metrics.recordPractice(now, false);
  metrics.recordPractice(midnight - 1, true);
  metrics.recordPractice(midnight, true);
  const report = openMetrics(db, midnight + 1).snapshot(midnight + 1);
  assert.equal(report.practiceSince, new Date(now).toISOString());
  assert.equal(report.days.at(-3).practiceGuesses, null);
  assert.equal(report.days.at(-3).practiceWins, null);
  assert.deepEqual(report.days.slice(-2).map(d => [d.practiceGuesses, d.practiceWins]), [[2, 1], [1, 1]]);
  assert.equal(report.days.at(-1).players, 0);
  assert.equal(report.days.at(-1).guesses, 0);
  assert.equal(report.profileCount, 6);
  assert.deepEqual(report.participants, []);
  assert.deepEqual(report.practiceParticipants, []);
});

test("practice details cover only attributed requests, preserving earlier aggregate totals", t => {
  const { db } = fixture(t);
  const metrics = openMetrics(db, now - 10000);
  metrics.recordPractice(now - 8000, true); // Before per-player accounting.
  assert.deepEqual(metrics.snapshot(now).practiceParticipants, []);
  assert.equal(metrics.captureStaff(today, "key1", "testOne"), false);
  metrics.recordPractice(now, true, 1);
  metrics.recordPractice(now, false, 2);
  metrics.recordPractice(now, true, 2);
  metrics.recordPractice(now, true, 2);
  metrics.captureStaff(today, "key2", "testTwo");
  const report = metrics.snapshot(now);
  assert.deepEqual(report.participants, []);
  assert.deepEqual(report.practiceParticipants, [
    { name: "咖啡", staffname: "testTwo", guesses: 3, wins: 2 },
    { name: "红茶", staffname: null, guesses: 1, wins: 1 }
  ]);
  assert.deepEqual(report.days.at(-1), {
    date: today, players: 0, finished: 0, guesses: 0, practiceGuesses: 5, practiceWins: 4
  });
  assert.doesNotMatch(JSON.stringify(report), /key[1-6]|browser_key|fingerprint/);
  const reopened = openMetrics(db, now);
  assert.deepEqual(reopened.snapshot(now), report);
  db.exec("UPDATE players SET name='乌龙茶' WHERE id=1");
  assert.equal(reopened.captureStaff(today, "key1", "testOne"), true);
  assert.deepEqual(reopened.snapshot(now).practiceParticipants[1],
    { name: "乌龙茶", staffname: "testOne", guesses: 1, wins: 1 });
});

test("the same browser shares daily and practice attribution but keeps counts separate", t => {
  const { db, guesses } = fixture(t);
  const metrics = openMetrics(db, now);
  metrics.recordPractice(now, true, 1);
  metrics.captureStaff(today, "key1", "testShared");
  guesses(1, 2);
  const initial = metrics.snapshot(now);
  assert.equal(initial.participants[0].staffname, "testShared");
  assert.equal(initial.participants[0].guesses, 2);
  assert.equal(initial.practiceParticipants[0].staffname, "testShared");
  assert.equal(initial.practiceParticipants[0].guesses, 1);
  metrics.captureStaff(today, "key1", "testOther");
  metrics.captureStaff(today, "key1", "testShared");
  const conflict = metrics.snapshot(now);
  assert.equal(conflict.participants[0].staffname, null);
  assert.equal(conflict.practiceParticipants[0].staffname, null);
  assert.deepEqual(conflict.days, initial.days);
  metrics.purgeStaff("2026-12-30");
  assert.equal(db.prepare("SELECT count(*) AS n FROM daily_practice").get().n, 0);
  assert.equal(db.prepare("SELECT count(*) AS n FROM daily_staff").get().n, 0);
  assert.deepEqual(metrics.snapshot(midnight).practiceParticipants, []);
  metrics.recordPractice(midnight, false, 1);
  const next = metrics.snapshot(midnight);
  assert.deepEqual(next.days.at(-2), initial.days.at(-1));
  assert.deepEqual(next.practiceParticipants, [{ name: "红茶", staffname: null, guesses: 1, wins: 0 }]);
});

test("local dashboard archives before purge and drops all login fields", t => {
  const {db,guesses,finish}=fixture(t);
  const metrics=openMetrics(db,now);
  guesses(1,3);
  guesses(2,2);
  finish(2,now);
  metrics.recordPractice(now,true,1);
  metrics.captureStaff(today,"key1","privateLogin");
  const report=metrics.snapshot(midnight,today);
  assert.equal(report.dailyComplete,true);
  assert.equal(report.practiceComplete,true);
  assert.deepEqual(report.participants.map(p=>p.guesses),[2,3]);
  assert.deepEqual(report.practiceParticipants,[{name:"红茶",guesses:1,wins:1}]);
  db.exec("DELETE FROM attempts");
  assert.deepEqual(openMetrics(db,midnight).snapshot(midnight,today),report);
  assert.doesNotMatch(JSON.stringify(report),/privateLogin|staffname|fingerprint/);
});

test("a long shutdown preserves unarchived daily and practice details beyond the dashboard window", t => {
  const {db,guesses}=fixture(t);
  const metrics=openMetrics(db,now);
  guesses(1,3);
  metrics.recordPractice(now,true,1);
  metrics.captureStaff(today,"key1","privateLogin");
  const later=now+60*86400000;
  assert.equal(openMetrics(db,later).snapshot(later,today),null);
  openMetrics(db,later+86400000);
  const saved=db.prepare("SELECT rows_json FROM admin_day_details WHERE day=? AND accounts_only=0").get(today);
  assert.ok(saved);
  assert.deepEqual(JSON.parse(saved.rows_json),{
    participants:[{name:"红茶",guesses:3,finishedAt:null,rank:null}],
    practiceParticipants:[{name:"红茶",guesses:1,wins:1}]
  });
});
