import test from "node:test";
import assert from "node:assert/strict";
import { once } from "node:events";
import data from "../data.js";
import { engines } from "./engines.mjs";
import { createApp } from "./http.mjs";
import { dayAt } from "./leaderboard.mjs";
import { existsSync, readFileSync } from "node:fs";

const withResources=existsSync(new URL("../models/light.bin",import.meta.url));
test("both real models share the encoder without mixing their results", {skip:!withResources}, async t=>{
  const {legacyScore,fullScore}=await engines({full:true});
  const targetId=data.lexicon.findIndex(e=>e.w==="跑步");
  const cases=[
    ["短跑",49.81,71.00],["跳远",58.94,38.33],["跳高",58.56,40.21],["长跑",99.99,65.44],["跑步机",99.99,62.84]
  ];
  await Promise.all(cases.map(async ([word,old,next])=>{
    const g={word,targetId};
    const results=await Promise.all([legacyScore(g),fullScore(g)]);
    assert.deepEqual(results.map(r=>r.score),[old,next]);
  }));
  let now=Date.parse("2026-12-30T15:59:40Z");
  const app=createApp(legacyScore,{dbPath:":memory:",now:()=>now,pickDaily:()=>targetId,
    fullScore,rollout:()=>({practice:true,dailyFrom:"2026-12-31"})});
  app.listen(0,"127.0.0.1"); await once(app,"listening"); t.after(()=>app.close());
  const url="http://127.0.0.1:"+app.address().port;
  const cookie=(await fetch(url+"/")).headers.get("set-cookie").split(";")[0];
  const post=async(path,body)=>{
    const r=await fetch(url+path,{method:"POST",headers:{cookie,"Content-Type":"application/json","X-DoraWords-Client":"4"},body:JSON.stringify(body)});
    assert.equal(r.status,200);
    const v=await r.json();
    assert.doesNotMatch(JSON.stringify(v),/"(version|target|targetId|word|cosine|logit|relation|staffname)":/);
    return v;
  };
  const daily=()=>post("/api/score",{mode:"daily",date:dayAt(now),word:"短跑"});
  assert.equal((await daily()).score,49.81);
  const {roundId}=await post("/api/practice",{action:"new"});
  const play=()=>post("/api/score",{mode:"practice",roundId,word:"隔离验证词"});
  const before=await play();
  now+=40000;
  assert.equal((await daily()).score,71);
  assert.deepEqual(await play(),before);
  for (const path of ["/models/light.bin","/models/concepts.json","/server/ranking/full.onnx","/server/engines.mjs"]) {
    assert.equal((await fetch(url+path)).status,404);
  }
});
test("changelog is available on demand and displays the approved score example",()=>{
  const html=readFileSync(new URL("../index.html",import.meta.url),"utf8");
  assert.match(html,/id="updatesModal" hidden/);
  assert.match(html,/「短跑」终于跑赢了「跳远」/);
  for (const score of ["71.00%","40.21%","38.33%"])assert.ok(html.includes(score));
  assert.ok(html.includes("已开始的对局沿用原规则，战绩和排名保留。"));
});
