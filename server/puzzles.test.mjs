import test from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { openPuzzles } from "./puzzles.mjs";
import data from "../data.js";

test("server selection persists across restarts, and new puzzles avoid repeats", t => {
  const db = new DatabaseSync(":memory:");
  t.after(() => db.close());
  const puzzles = openPuzzles(db);
  const day = "2026-12-29";
  const now = Date.parse(day);
  const daily = puzzles.daily(day);
  const round = puzzles.practice("player", "resume", day, now);
  const first = puzzles.resolveRound("player", round, day);
  assert.ok(data.lexicon[daily].target);
  assert.notEqual(first,daily);
  const reopened = openPuzzles(db);
  assert.equal(reopened.daily(day),daily);
  assert.equal(reopened.practice("player","resume",day,now),round);
  assert.equal(reopened.resolveRound("player",round,day),first);
  assert.notEqual(reopened.daily("2026-12-30"),daily);
  const used = new Set([first,daily]);
  for (let i=0; i<24; i++) {
    const id = reopened.practice("player","new",day,now+i);
    const selected = reopened.resolveRound("player",id,day);
    assert.ok(Number.isInteger(selected) && !used.has(selected));
    used.add(selected);
  }
  assert.equal(reopened.commitRound("player",round,true,now+30),false);
});

test("legacy practice can be resumed once, retaining the same word and no extra scores", async t => {
  const { createApp } = await import("./http.mjs");
  const { once } = await import("node:events");
  const { subtle } = await import("node:crypto");
  let seen;
  const app = createApp(async ({word,targetId})=>{
    seen = data.lexicon[targetId].w;
    return {score: seen === word ? 100 : 20, exact: seen === word};
  }, { now: () => Date.parse("2026-12-29T12:00:00+08:00") });
  app.listen(0,"127.0.0.1");
  await once(app,"listening");
  t.after(()=>app.close());
  const base = "http://127.0.0.1:" + app.address().port;
  const start = await fetch(base+"/");
  const cookie = start.headers.get("set-cookie").split(";")[0];
  const {publicKey} = await (await fetch(base+"/api/migration-key")).json();
  assert.ok(!publicKey.d);
  const key = await subtle.importKey("jwk",publicKey,{name:"RSA-OAEP",hash:"SHA-256"},false,["encrypt"]);
  async function migrate(word) {
    const sealed = Buffer.from(await subtle.encrypt({name:"RSA-OAEP"},key,new TextEncoder().encode(word))).toString("base64");
    return post("/api/practice",{action:"migrate",sealed});
  }
  async function post(path,body) {
    return fetch(base+path,{method:"POST",headers:{cookie,"Content-Type":"application/json"},body:JSON.stringify(body)});
  }
  const oldWord = "夏天";
  const migrated = await (await migrate(oldWord)).json();
  assert.deepEqual(Object.keys(migrated),["roundId"]);
  assert.deepEqual(await (await migrate(oldWord)).json(),migrated);
  assert.equal((await migrate("冬天")).status,409);
  assert.deepEqual(await (await post("/api/practice",{action:"resume"})).json(),migrated);
  assert.equal(seen,undefined);
  const result = await post("/api/score",{word:"随意猜一猜",mode:"practice",roundId:migrated.roundId});
  assert.equal(seen,oldWord);
  assert.deepEqual(await result.json(),{score:20,exact:false});
});

test("cutover pins an already active legacy puzzle while preserving all original rows", t => {
  const db = new DatabaseSync(":memory:");
  t.after(()=>db.close());
  db.exec(`
    CREATE TABLE attempts(day TEXT, player INTEGER, fingerprint TEXT);
    CREATE TABLE finishes(day TEXT, player INTEGER, guesses INTEGER, finished INTEGER);
    INSERT INTO attempts VALUES ('2026-12-29',1,'prior');
    INSERT INTO finishes VALUES ('2026-12-29',2,7,1798500000000);
  `);
  const records=()=>["attempts","finishes"].map(table=>db.prepare("SELECT * FROM "+table).all());
  const before=records();
  const day="2026-12-29";
  const oldIndex=data.lexicon.indexOf(data.targets[(362*31+17)%data.targets.length]);
  const overnight=openPuzzles(db,undefined,day);
  assert.equal(overnight.daily(day),oldIndex);
  const second=openPuzzles(db,undefined,"2026-12-30");
  assert.equal(second.daily(day),oldIndex);
  assert.notEqual(second.daily("2026-12-30"),oldIndex);
  assert.deepEqual(records(),before);
});
