import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync,existsSync } from "node:fs";
import {mkdtemp,rm} from "node:fs/promises";
import {join} from "node:path";
import {tmpdir} from "node:os";
import {once} from "node:events";
import data from "../data.js";
import { makeUtteranceReader } from "./ranking/utterance.mjs";
import { createApp } from "./http.mjs";
import { dayAt } from "./leaderboard.mjs";
import { engines } from "./engines.mjs";

const core=makeUtteranceReader(JSON.parse(readFileSync(new URL("./ranking/utterance-v5.json",import.meta.url))));
const now=()=>Date.parse("2027-03-03T05:05:00Z");
const today=dayAt(now());
const v4={version:"association-v4",practice:true,dailyFrom:"2026-12-31",rooms:true,upgradeActive:true};
const v5={...v4,version:"association-v5"};
const host="127.0.0.1";
async function request(url,login,path,body,status=200) {
  const headers=login?{staffname:login}:{};
  const options={headers};
  if (body) {
    Object.assign(headers,{"Content-Type":"application/json","X-DoraWords-Client":"4"});
    Object.assign(options,{method:"POST",body:JSON.stringify(body)});
  }
  const r=await fetch(url+path,options);
  const text=await r.text();
  assert.equal(r.status,status,path+" "+text.slice(0,80));
  return r.headers.get("content-type")?.includes("application/json") ? JSON.parse(text) : text;
}
async function start(server) {
  server.listen(0,host);await once(server,"listening");
  return "http://"+host+":"+server.address().port;
}
function stop(server) {
  server.endWatches();
  return new Promise(resolve=>server.close(resolve));
}

test("V5 phrase boundaries keep substantive actions and remove the surrounding guess frame",()=>{
  for(const s of ["老师讲课","夏天","全家吃年夜饭","深夜里的医院","跑步机","护照","我想吃饭","人民的选择"])assert.equal(core(s),s);
  assert.equal(core("我猜是橘子"),"橘子");
});

test("V5 switches active rounds, preserves assigned policy, scores stored history without writing it",async t=>{
  const dir=await mkdtemp(join(tmpdir(),"dw-v5-"));
  const dbPath=join(dir,"local.sqlite");
  let policy=v4;
  const engine=n=>async({word})=>({score:word==="猜中"?100:n,exact:word==="猜中"});
  const open=()=>createApp(engine(10),{fullScore:engine(20),learnedScore:engine(40),fifthScore:engine(50),
    rollout:()=>policy,gameProxy:host,dbPath,now});
  let app=open();let url=await start(app);
  t.after(async()=>{await stop(app);await rm(dir,{recursive:true,force:true});});
  const who="upgrade",ask=(path,body,status)=>request(url,who,path,body,status);
  const daily={mode:"daily",date:today};
  const score=(scope,word,status)=>ask("/api/score",{...scope,word},status);
  const round=await ask("/api/practice",{action:"new"});
  const practice={mode:"practice",roundId:round.roundId};
  assert.equal((await score(daily,"旧词")).score,40);
  assert.equal((await score(practice,"旧词")).score,40);
  policy=v5;
  assert.match(await ask("/"),/data-score-revision="5"/);
  assert.equal((await ask("/api/practice",{action:"resume"})).roundId,round.roundId);
  for (const scope of [daily,practice]) {
    const scores=await ask("/api/history-scores",{...scope,words:["旧词","从未猜过"]});
    assert.deepEqual(scores,{scores:[50,null]});
    assert.equal((await score(scope,"新词")).score,50);
  }
  assert.equal((await ask("/api/daily")).guesses,2);
  const win=await score(daily,"猜中");
  assert.equal(win.standing.guesses,3);
  const other=await request(url,"newplayer","/api/practice",{action:"new"});
  await stop(app);
  policy={practice:false,upgradeActive:false};
  app=open();url=await start(app);
  await score(daily,"重试",409);
  assert.deepEqual((await ask("/api/daily")).me,win.standing);
  assert.equal((await score(practice,"旧策略")).score,40);
  assert.equal((await request(url,"newplayer","/api/score",{...practice,roundId:other.roundId,word:"保留"})).score,50);
});

test("V5 selected but unavailable fails closed and never awards an attempt",async t=>{
  const server=createApp(async()=>({score:33,exact:false}),{dbPath:":memory:",gameProxy:host,now,rollout:()=>v5});
  const url=await start(server);t.after(()=>stop(server));
  await request(url,"tester","/api/score",{mode:"daily",date:today,word:"起点"},503);
  assert.equal((await request(url,"tester","/api/daily")).guesses,0);
});

test("real V5 HTTP scoring preserves the raw exact-match rule, rooms and private resources",{
  skip:!existsSync(new URL("../models/light.bin",import.meta.url))},async t=>{
  const all=await engines({full:true,learned:true,v5:true});
  const id=t=>data.lexicon.findIndex(e=>e.w===t);
  const direct=(target,word)=>all.fifthScore({targetId:id(target),word});
  const base=await all.learnedScore({targetId:id("春节"),word:"菊次郎打滴滴"});
  assert.equal(base.score,75.91);
  const noise=await direct("春节","菊次郎打滴滴");
  assert.ok(noise.score<35);
  assert.ok((await direct("春节","年夜饭")).score>noise.score+25);
  assert.ok((await direct("春节","全家吃年夜饭")).score>noise.score+25);
  assert.ok((await direct("跑步","短跑")).score>(await direct("跑步","跳远")).score);
  assert.ok((await direct("护照","出国")).score>(await direct("护照","学校")).score);
  const server=createApp(all.legacyScore,{...all,dbPath:":memory:",gameProxy:host,now,
      pickDaily:()=>id("春节"),rollout:()=>v5});
  const url=await start(server);t.after(()=>stop(server));
  const alice=(path,body,status)=>request(url,"localalice",path,body,status);
  const bob=(path,body,status)=>request(url,"localbob",path,body,status);
  const guess=word=>alice("/api/score",{mode:"daily",date:today,word});
  await request(url,null,"/api/score",{mode:"daily",date:today,word:"本地"},401);
  const reply=await guess("菊次郎打滴滴");
  assert.equal(reply.score,noise.score);
  assert.doesNotMatch(JSON.stringify(reply),/target|staffname|features|春节|logit|association-v5/);
  const almost=await guess("我猜是春节");
  assert.equal(almost.exact,false);assert.ok(almost.score<100);
  const won=await guess("春节");
  assert.equal(won.exact,true);assert.equal(won.score,100);assert.equal(won.standing.guesses,3);
  const room=await alice("/api/rooms",{mode:"shared"});
  const root="/api/rooms/"+room.code;
  await bob(root+"/join",{});
  await alice(root+"/start",{});
  const g={roundNo:1,word:"测试线索"};
  const result=await alice(root+"/guess",g);
  assert.equal(result.score,(await bob(root+"/guess",g)).score);
  assert.deepEqual((await alice("/api/history-scores",{code:room.code,mode:"room",roundNo:1,words:["测试线索"]})).scores,[result.score]);
  for(const path of ["/server/ranking/association-v5.onnx","/server/ranking/utterance-v5.json","/server/ranking/cards-v5.json",
    "/server/ranking/cards-v5.i8","/ranking/v5/data/new-train.json","/api/targets","/api/compare"])await alice(path,null,404);
});
