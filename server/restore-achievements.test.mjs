import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm, copyFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { openAchievements } from "./achievements.mjs";
import { openIdentities } from "./identity.mjs";
import { restoreAchievements } from "../scripts/restore-achievements.mjs";

test("pre-launch recovery uses verified identities and preserves later activity and prior awards", async t => {
  const dir = await mkdtemp(join(tmpdir(), "dw-history-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const [source, base, target] = ["old", "base", "live"].map(f => join(dir, f));
  const day = "2026-01-05";
  let db = new DatabaseSync(source);
  db.exec(`CREATE TABLE players(id INTEGER PRIMARY KEY, browser_key TEXT UNIQUE, name TEXT);
    CREATE TABLE daily_staff(day TEXT, player INTEGER, staffname TEXT, PRIMARY KEY(day,player));
    CREATE TABLE attempts(day TEXT, player INTEGER, fingerprint TEXT);
    CREATE TABLE finishes(id INTEGER PRIMARY KEY, day TEXT, player INTEGER, guesses INTEGER, finished INTEGER);
    CREATE TABLE daily_practice(day TEXT, player INTEGER, guesses INTEGER, wins INTEGER, PRIMARY KEY(day,player));
    CREATE TABLE practice_rounds(browser_key TEXT PRIMARY KEY, updated INTEGER);`);
  const key = openIdentities(db, day);
  for (const [id, name] of [[1,"alice"],[2,"bob"],[3,"carol"]]) {
    db.prepare("INSERT INTO players VALUES(?,?,?)").run(id, key(name), name);
    db.prepare("INSERT INTO daily_staff VALUES(?,?,?)").run(day, id, id === 3 ? "wrong" : name);
    db.prepare("INSERT INTO attempts VALUES(?,?,'test')").run(day, id);
    db.prepare("INSERT INTO daily_practice VALUES(?,?,5,1)").run(day, id);
  }
  db.close();
  await copyFile(source, base);
  db = new DatabaseSync(base);
  db.exec(`DELETE FROM attempts;
    DELETE FROM daily_practice;
    INSERT INTO finishes VALUES(1,'2026-01-05',1,3,123);
    INSERT INTO daily_practice VALUES('2026-03-15',1,92,9);
    UPDATE players SET name='changed' WHERE id=1;`);
  openAchievements(db);
  db.close();
  await copyFile(base, target);
  db = new DatabaseSync(target);
  db.exec("UPDATE achievement_profiles SET total_guesses=96 WHERE player=1");
  db.exec("UPDATE player_achievements SET seen=0 WHERE player=1 AND achievement='daily-win'");
  db.close();
  const run = apply => restoreAchievements(source, base, target, day, apply);
  assert.throws(() => restoreAchievements(source, base, target, "2026-03-15", true), /pre-launch/);
  const plan = run(false);
  const neverGiveUp = { minimum: 101, awarded: 0, verified: 0, unverified: 0, belowMinimum: 0, missingAward: 0 };
  assert.deepEqual(plan, { day, neverGiveUp, applied:false, players:2, practice:10, wins:2, unfinished:1, addedDays:1,
    recipients:2, badges:{"novice":1,"ten-wins":1,"double-line":1,"daily-first":1}, points:50, unverifiedLabels:1 });
  db = new DatabaseSync(target);
  assert.equal(db.prepare("SELECT sum(total_guesses) n FROM achievement_profiles").get().n, 96);
  db.exec("CREATE TRIGGER fail BEFORE UPDATE ON achievement_profiles WHEN NEW.player=2 BEGIN SELECT RAISE(ABORT,'stop'); END");
  assert.throws(() => run(true), /stop/);
  assert.equal(db.prepare("SELECT sum(total_guesses) n FROM achievement_profiles").get().n, 96);
  db.exec("DROP TRIGGER fail");
  assert.deepEqual(run(true), {...plan, applied:true});
  assert.deepEqual(run(true), {day, alreadyImported:true, neverGiveUp});
  const a = openAchievements(db);
  assert.equal(a.view(key("alice")).summary.unseen, 1);
  assert.equal(a.view(key("bob")).summary.unlocked, 1);
  assert.equal(a.view(key("carol")).summary.unlocked, 0);
  assert.deepEqual(db.prepare("SELECT total_guesses FROM achievement_profiles ORDER BY player").all()
    .map(r => r.total_guesses), [101, 6, 0]);
  db.close();
});
