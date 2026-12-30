import { test } from "node:test";
import assert from "node:assert/strict";
import { once } from "node:events";
import { mkdtemp,writeFile,rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { createApp } from "./http.mjs";
import { dayAt,openBoard } from "./leaderboard.mjs";
import data from "../data.js";
const clock = Date.parse("2026-12-30T05:00:00Z"), date=dayAt(clock);
const pickDaily=()=>data.lexicon.findIndex(e=>e.w==="雪山");
const home="127.0.0.1";
async function setup(t,gameProxy=home) {
  const tmp=await mkdtemp(join(tmpdir(),"dw-account-tests-"));
  const dbPath=join(tmp,"store.sqlite"),accessFile=join(tmp,"access.json");
  await writeFile(accessFile,JSON.stringify({login:"boardowner"}));
  let server,port,calls=0,now=clock;
  const score=async({word})=>{calls++;return {score:word==="雪山"?100:22,exact:word==="雪山"}};
  async function stop(){if(server?.listening)await new Promise(resolve=>server.close(resolve))}
  t.after(async()=>{await stop();await rm(tmp,{recursive:true,force:true})});
  async function start(){
    await stop();
    server=createApp(score,{dbPath,accessFile,gameProxy,now:()=>now,pickDaily});
    server.listen(0,home);await once(server,"listening");port=server.address().port;
  }
  async function req(path,staffname,body,status=200){
    const headers={cookie:"dw_player="+"3".repeat(64),"x-forwarded-for":home};
    if(staffname!==null)headers.staffname=staffname;
    if(body)headers["content-type"]="application/json";
    const r=await fetch("http://"+home+":"+port+path,{method:body?"POST":"GET",headers,body:body&&JSON.stringify(body)});
    assert.equal(r.status,status,path);
    assert.equal(r.headers.get("set-cookie"),null);
    const v=await r.text();
    return r.headers.get("content-type").includes("application/json")?JSON.parse(v):v;
  }
  const overview=()=>req("/api/admin/overview","boardowner");
  return {dbPath,start,req,calls:()=>calls,overview,tomorrow:()=>{now+=86400000}};
}

test("account mode refuses missing login and untrusted peers before scoring or creating game data",async t=>{
  for(const [proxy,login,status] of [[home,null,401],[home,"bad,login",401],["192.0.2.9","validname",403],["","validname",403]]){
    const {start,dbPath,req,calls}=await setup(t,proxy);
    await start();
    for (const path of ["/","/index.html","/api/leaderboard","/api/daily","/api/me","/api/migration-key"]) await req(path,login,null,status);
    for (const [path,body] of [["/api/practice",{action:"new"}],["/api/profile",{name:"这个名字"}],
      ["/api/score",{mode:"daily",date,word:"雪山"}],["/api/score",{mode:"practice",word:"猜测",roundId:"round"}]]) {
      assert.equal((await req(path,login,body,status)).error,"login_required");
    }
    await req("/healthz",null);
    assert.equal(calls(),0);
    const db=new DatabaseSync(dbPath,{readOnly:true});
    for (const table of ["players","finishes","attempts","daily_practice","practice_rounds","daily_staff","daily_puzzles"]) {
      assert.equal(db.prepare("SELECT count(*) n FROM "+table).get().n,0,table);
    }
    db.close();
  }
});

test("ranks and metrics use the same verified accounts, including one-shot wins, and preserve raw history",async t=>{
  const {dbPath,start,req,overview,tomorrow}=await setup(t);
  const before=openBoard(dbPath,clock,pickDaily);
  // Seed a guest winner, an unlabelled key, a conflicting label and two guest attempts.
  const win=(key,login)=>{before.record(date,key,"雪山",true,clock-10);if(login)before.captureStaff(date,key,login)};
  win("4".repeat(64),"notanaccount");
  win(before.staffKey("missing"));
  win(before.staffKey("conflict"),"conflict");
  before.captureStaff(date,before.staffKey("conflict"),"otheraccount");
  win(before.staffKey("mismatch"),"wrong");
  for (const k of ["5","6"]) {
    before.record(date,k.repeat(64),"试",false,clock-20);
    before.recordPractice(clock,false,before.playerId(k.repeat(64)));
  }
  win(before.staffKey("first"),"first");
  before.close();
  await start();
  const daily=(user,word,status)=>req("/api/score",user,{mode:"daily",date,word},status);
  assert.match(await req("/","viewer"),/data-save-id/);
  assert.equal((await req("/api/leaderboard","viewer")).total,1);
  assert.equal((await daily("second","雪山")).standing.rank,2);
  assert.equal((await daily("second","雪山",409)).me.rank,2);
  await daily("pending","山");
  await daily("pending","山");
  await daily("pending","雪");
  const {roundId}=await req("/api/practice","practiceonly",{action:"new"});
  await req("/api/score","practiceonly",{mode:"practice",roundId,word:"一"});
  const publicBoard=await req("/api/leaderboard","second");
  assert.deepEqual(publicBoard.entries.map(e=>e.rank),[1,2]);
  assert.equal(publicBoard.me.rank,2);
  assert.doesNotMatch(JSON.stringify(publicBoard),/staffname|first|second|browser_key/);
  const snap=await overview();
  assert.deepEqual(snap.participants.map(r=>r.staffname),["first","second","pending"]);
  assert.deepEqual(snap.practiceParticipants.map(r=>r.staffname),["practiceonly"]);
  assert.deepEqual(snap.days.at(-1),{date,players:3,finished:2,guesses:4,practiceGuesses:1,practiceWins:0});
  assert.equal(snap.accountsOnly,true);
  assert.equal(snap.profileCount,8); // All account keys, including the viewer. No browser keys.
  const ro=new DatabaseSync(dbPath,{readOnly:true});
  assert.equal(ro.prepare("SELECT count(*) n FROM finishes").get().n,6);
  assert.equal(ro.prepare("SELECT count(*) n FROM attempts").get().n,4);
  ro.close();
  await start();
  assert.deepEqual((await overview()).days.at(-1),snap.days.at(-1));
  tomorrow();
  const newDate=dayAt(clock+86400000);
  await req("/api/score","first",{mode:"daily",date:newDate,word:"新题"});
  await start();
  const next=await overview();
  assert.deepEqual(next.days.at(-2),snap.days.at(-1));
  assert.equal(next.days.at(-1).players,1);
  assert.equal(next.participants.length,1);
  assert.equal(next.practiceParticipants.length,0);
  const check=new DatabaseSync(dbPath,{readOnly:true});
  assert.equal(check.prepare("SELECT count(*) n FROM daily_staff WHERE day=?").get(date).n,0);
  assert.equal(check.prepare("SELECT count(*) n FROM account_day_totals").get().n,1);
  check.close();
});

test("owner selects a Beijing day without changing live gameplay or exposing archived logins",async t=>{
  const {start,req,overview,tomorrow,dbPath}=await setup(t);
  await start();
  for (const [user,word] of [["winner","雪山"],["pending","山"]]) {
    await req("/api/score",user,{mode:"daily",date,word});
  }
  const {roundId}=await req("/api/practice","randomplayer",{action:"new"});
  await req("/api/score","randomplayer",{mode:"practice",roundId,word:"二"});
  const initial=await overview();
  const path="/api/admin/overview?date="+date;
  tomorrow();
  await start();
  await req(path,"winner",null,403);
  const past=await req(path,"boardowner");
  assert.equal(past.date,dayAt(clock+86400000));
  assert.equal(past.selectedDate,date);
  assert.deepEqual(past.days.at(-2),initial.days.at(-1));
  for(const key of ["participants","practiceParticipants"]) {
    assert.deepEqual(past[key],initial[key].map(({staffname,...row})=>row));
  }
  assert.doesNotMatch(JSON.stringify(past),/staffname|winner|pending|randomplayer|browser_key|fingerprint/);
  assert.deepEqual((await overview()).participants,[]);
  for(const bad of ["2026-12-32","2026-12-01","2027-01-01","",date+"&date="+date]) {
    await req("/api/admin/overview?date="+bad,"boardowner",null,400);
  }
  for(let i=0;i<28;i++) tomorrow();
  assert.deepEqual((await req(path,"boardowner")).participants,past.participants);
  tomorrow();
  await overview();
  await req(path,"boardowner",null,400);
  const db=new DatabaseSync(dbPath,{readOnly:true});
  const archived=db.prepare("SELECT rows_json FROM admin_day_details WHERE day=? AND accounts_only=1").get(date);
  assert.ok(archived);
  assert.deepEqual(JSON.parse(archived.rows_json),{
    participants:past.participants, practiceParticipants:past.practiceParticipants
  });
  assert.equal(db.prepare("SELECT count(*) n FROM account_day_totals").get().n,1);
  db.close();
});

test("pre-upgrade totals keep only reproducible winners and never substitute today's rows", async t=>{
  const {start,req,tomorrow,dbPath,overview}=await setup(t);
  await start();
  for(const [user,word] of [["verified","雪山"],["other","雪"]]){
    await req("/api/score",user,{mode:"daily",date,word});
  }
  const {roundId}=await req("/api/practice","other",{action:"new"});
  await req("/api/score","other",{mode:"practice",roundId,word:"山"});
  tomorrow();
  await overview();
  const db=new DatabaseSync(dbPath);
  t.after(()=>db.close());
  db.exec("DELETE FROM admin_day_details");
  const history=()=>req("/api/admin/overview?date="+date,"boardowner");
  const old=await history();
  assert.equal(old.days.at(-2).players,2);
  assert.equal(old.participants.length,1);
  assert.equal(old.participants[0].rank,1);
  assert.equal(old.dailyComplete,false);
  assert.equal(old.practiceComplete,false);
  assert.deepEqual(old.practiceParticipants,[]);
  assert.doesNotMatch(JSON.stringify(old),/verified|staffname/);
  db.exec("UPDATE account_day_totals SET finished=0");
  assert.deepEqual((await history()).participants,[]);
});

test("verified practice backup restores only the missing history without changing daily rows or totals",async t=>{
  const {backup}=await import("node:sqlite");
  const {restorePractice}=await import("../scripts/restore-practice.mjs");
  const {start,req,tomorrow,dbPath,overview}=await setup(t);
  await start();
  await req("/api/score","winner",{mode:"daily",date,word:"雪山"});
  const {roundId}=await req("/api/practice","tester",{action:"new"});
  const guess=word=>req("/api/score","tester",{mode:"practice",roundId,word});
  await guess("山");
  const [{name}]=(await overview()).practiceParticipants;
  const db=new DatabaseSync(dbPath);
  t.after(()=>db.close());
  const source=dbPath+".backup";
  await backup(db,source);
  await guess("雪山");
  tomorrow();
  const today=await overview();
  db.exec("DELETE FROM admin_day_details");
  const get=()=>req("/api/admin/overview?date="+date,"boardowner");
  const before=await get();
  const now=clock+86400000;
  const run=apply=>restorePractice(source,dbPath,date,{now,apply});
  assert.equal(run(false).players,1);
  assert.deepEqual(await get(),before);
  assert.throws(()=>restorePractice(source,dbPath,date,{now:clock,apply:true}),/window/);
  assert.throws(()=>restorePractice(source,dbPath,date,{now:clock+30*86400000,apply:true}),/window/);
  db.exec("UPDATE account_day_totals SET practice_guesses=0");
  assert.throws(()=>run(true),/conflicts/);
  db.exec("UPDATE account_day_totals SET practice_guesses=2");
  assert.equal(run(true).guesses,1);
  assert.throws(()=>run(true),/already exists/);
  await start();
  const past=await get();
  assert.deepEqual(past.participants,before.participants);
  assert.deepEqual(past.days,before.days);
  assert.equal(past.practiceComplete,false);
  assert.deepEqual(past.practiceParticipants,[{name,guesses:1,wins:0}]);
  assert.doesNotMatch(JSON.stringify(past),/staffname|tester|browser_key|fingerprint/);
  assert.deepEqual(await overview(),today);
  await req("/api/admin/overview?date="+date,"tester",null,403);
});
