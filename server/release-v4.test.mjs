import {test} from "node:test";
import assert from "node:assert/strict";
import {once} from "node:events";
import {mkdtemp,writeFile,rm} from "node:fs/promises";
import {existsSync,readFileSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {runInNewContext} from "node:vm";
import {DatabaseSync} from "node:sqlite";
import {createApp} from "./http.mjs";
import {engines} from "./engines.mjs";
import {dayAt} from "./leaderboard.mjs";
import data from "../data.js";

const home="127.0.0.1";
const admin="testowner";
const active={practice:true,dailyFrom:"2026-12-01",rooms:true,upgradeActive:true,version:"association-v4"};
const base={practice:true,dailyFrom:"2026-12-01"};
async function fixture(t) {
  const dir=await mkdtemp(join(tmpdir(),"dw-room-stats-"));
  const dbPath=join(dir,"tmp.sqlite"),accessFile=join(dir,"owner.json");
  await writeFile(accessFile,JSON.stringify({login:admin}));
  let now=Date.parse("2026-12-31T15:10:00Z"),server,url,config={...active},calls=0;
  const scoring=score=>async({word})=>{
    calls++;
    return {exact:word==="命中",score:word==="命中"?100:score,cosine:.25};
  };
  async function stop(){if(server?.listening){server.endWatches();await new Promise(r=>server.close(r))}}
  async function start(){
    await stop();
    server=createApp(scoring(11),{dbPath,accessFile,gameProxy:home,now:()=>now,fullScore:scoring(55),
      learnedScore:scoring(88.12),rollout:()=>config,pickDaily:()=>0});
    server.listen(0,home);
    await once(server,"listening");
    url="http://127.0.0.1:"+server.address().port;
  }
  t.after(async()=>{await stop();await rm(dir,{recursive:true,force:true})});
  await start();
  async function request(login,path,body,status=200){
    const headers=login?{staffname:login}:{};
    const opts={headers};
    if(body){
      Object.assign(headers,{"X-DoraWords-Client":"4","Content-Type":"application/json"});
      Object.assign(opts,{method:"POST",body:JSON.stringify(body)});
    }
    const r=await fetch(url+path,opts);
    const content=await r.text();
    assert.equal(r.status,status,path+" "+content.slice(0,120));
    return r.headers.get('content-type')?.includes('application/json')?JSON.parse(content):content;
  }
  function read(sql,...args) {
    const db=new DatabaseSync(dbPath,{readOnly:true});
    try{return db.prepare(sql).all(...args).map(r=>({...r}))}finally{db.close()}
  }
  return {request,start,read,configure:p=>{config=p},calls:()=>calls,
    overview:day=>request(admin,"/api/admin/overview"+(day?"?date="+day:"")),
    at:time=>{now=Date.parse(time)},tick:n=>{now+=n},day:()=>dayAt(now)};
}

test("room activity counts committed actions, not passive visits, retries, invalid attempts or room lifetime",async t=>{
  const {request:ask,overview,start,day,at,read,tick}=await fixture(t);
  const date=day(),a="roomowner",b="guestmember",c="observer",r="/api/rooms";
  await ask(null,r,{},401);
  await ask(c,"/api/admin/overview",null,403);
  await ask(c,r);
  await ask(a,r,{visibility:"private",password:"x"},400);
  assert.equal((await overview()).roomStats.summary.created,0);
  const priv=await ask(a,r,{visibility:"private",mode:"shared",password:"only-a-fixture"});
  const path=r+"/"+priv.code;
  await ask(c,path+"/join",{password:"wrong"},403);
  await ask(b,path+"/join",{invite:priv.inviteToken});
  await ask(b,path+"/join",{});
  await ask(b,path);
  await ask(b,path+"/start",{},403);
  let s=await overview();
  assert.equal(s.roomStats.summary.created,1);
  assert.deepEqual(s.roomStats.live,{waiting:1,racing:0});
  assert.equal(s.roomStats.summary.entered,2);
  assert.equal(s.roomStats.summary.players,0);
  assert.equal(s.roomStats.participants.length,2);
  assert.doesNotMatch(JSON.stringify(s.roomStats),/inviteToken|password|only-a-fixture|observer|browser_key|"code"|"word"/);
  tick(5000);
  await ask(a,path+"/start",{});
  const guess=(login,roundNo,word)=>ask(login,path+"/guess",{roundNo,word});
  const wrong=await guess(a,1,"线索");
  assert.equal(wrong.score,88.12);
  assert.equal((await guess(a,1,"线索")).duplicate,true);
  assert.deepEqual((await overview()).roomStats.live,{waiting:0,racing:1});
  await ask(c,path+"/guess",{roundNo:1,word:"线索"},403);
  tick(8500);
  const won=await guess(b,1,"命中");
  assert.equal(won.exact,true);
  assert.equal(won.room.winner.guesses,1);
  await ask(a,path+"/rematch",{});
  assert.equal((await overview()).roomStats.summary.rounds,1);
  await ask(a,path+"/start",{});
  tick(3500);
  await guess(a,2,"命中");
  await ask(a,path+"/leave",{});
  await ask(b,path+"/leave",{});
  const pub=await ask(a,r,{});
  await ask(b,r+"/"+pub.code+"/join",{});
  await ask(b,r+"/"+pub.code+"/leave",{});
  await ask(b,r+"/"+pub.code+"/join",{});
  await start();
  s=await overview();
  const expected={created:2,creators:1,public:1,private:1,solo:1,shared:1,entered:2,players:2,
    rounds:2,rematches:1,finished:2,guesses:3,averagePlayers:2,averageDurationMs:6000};
  assert.deepEqual(s.roomStats.summary,expected);
  assert.deepEqual(s.roomStats.participants.map(x=>[x.staffname,x.created,x.guesses,x.wins]),[[a,2,2,1],[b,0,1,1]]);
  assert.equal(s.days.at(-1).players,0);
  assert.equal(s.days.at(-1).practiceGuesses,0);
  assert.equal((await ask(a,"/api/leaderboard")).total,0);
  assert.doesNotMatch(JSON.stringify(await ask(b,r+"/"+pub.code)),/roomStats|staffname|roomowner|guestmember/);
  assert.equal((await overview("2026-12-30")).roomStats.summary,null);
  at("2027-01-01T16:00:00Z");
  await ask(a,r);
  assert.deepEqual((await overview()).roomStats.live,{waiting:0,racing:0});
  const older=(await overview(date)).roomStats;
  assert.deepEqual(older.summary,expected);
  assert.equal(older.participants.length,2);
  assert.equal(older.live,null);
  assert.doesNotMatch(JSON.stringify(older),/staffname|roomowner|guestmember/);
  assert.equal(read("SELECT count(*) n FROM room_activity")[0].n,0);
  await start();
  assert.deepEqual((await overview(date)).roomStats,older);
});

test("cross-midnight completion goes to finish day, host and start stay on original day",async t=>{
  const {request:ask,day,at,overview}=await fixture(t);
  const d=day(),a="host",b="member";
  const p="/api/rooms/"+(await ask(a,"/api/rooms",{})).code;
  await ask(b,p+"/join",{});
  at("2026-12-31T15:59:55Z");
  await ask(a,p+"/start",{});
  at("2026-12-31T16:00:04Z");
  await ask(b,p+"/guess",{word:"命中",roundNo:1});
  const today=await overview();
  const prev=await overview(d);
  assert.equal(prev.roomStats.summary.rounds,1);
  assert.equal(prev.roomStats.summary.finished,0);
  assert.equal(today.roomStats.summary.rounds,0);
  assert.equal(today.roomStats.summary.created,0);
  assert.equal(today.roomStats.summary.finished,1);
  assert.equal(today.roomStats.summary.players,1);
  assert.equal(today.roomStats.summary.averageDurationMs,9000);
});

test("active upgrades preserve existing versions, progress, awards and completed games; review is read-only",async t=>{
  const {request:ask,overview,day,configure,start,read,calls,tick}=await fixture(t);
  const date=day(),a="active",b="other",win="winner";
  const daily={mode:"daily",date},practice={mode:"practice"};
  const post=(login,scope,word,status)=>ask(login,"/api/score",{...scope,word},status);
  const review=(login,scope,words,status)=>ask(login,"/api/history-scores",{...scope,words},status);
  configure(base);
  const {roundId}=await ask(a,"/api/practice",{action:"new"});practice.roundId=roundId;
  assert.equal((await post(a,daily,"苹果")).score,55);
  assert.equal((await post(a,practice,"苹果")).score,55);
  const result=await post(win,daily,"命中");
  await review(a,daily,["苹果"],409);
  const oldVersions=read('SELECT * FROM score_versions');
  const before=await overview(),awards=await ask(a,"/api/achievements");
  configure(active);
  await start();
  assert.equal((await ask(a,"/api/practice",{action:"resume"})).roundId,roundId);
  assert.match(await ask(a,"/"),/data-score-revision="4"/);
  const count=calls();
  assert.deepEqual(await review(a,daily,["苹果","全新","命中"]),{scores:[88.12,null,null]});
  assert.deepEqual(await review(a,practice,["苹果","新词"]),{scores:[88.12,null]});
  await review(b,practice,["苹果"],409);
  await review(win,daily,["命中"],409);
  await review(null,daily,["苹果"],401);
  await review(a,daily,Array(17).fill("苹果"),400);
  assert.equal(calls(),count+2);
  assert.deepEqual(await overview(),before);
  assert.deepEqual(await ask(a,"/api/achievements"),awards);
  assert.deepEqual(read('SELECT * FROM score_versions'),oldVersions);
  await post(win,daily,"再猜",409);
  assert.deepEqual((await ask(win,"/api/daily")).me,result.standing);
  assert.deepEqual((await ask(a,"/api/daily")).guesses,1);
  assert.equal((await post(a,daily,"下一词")).score,88.12);
  assert.equal((await post(a,practice,"下一词")).score,88.12);
  tick(8000);
  const cur=(await ask(a,"/api/practice",{action:"new"})).roundId;
  assert.equal((await post(a,{...practice,roundId:cur},"新局")).score,88.12);
  configure(base);
  assert.equal((await post(a,{...practice,roundId:cur},"回切后")).score,88.12);
});

test("solo room history is checked per member and never changes score or visit totals",async t=>{
  const {request:ask,overview}=await fixture(t);
  const a="owner",b="member",c="stranger",code=(await ask(a,"/api/rooms",{})).code;
  const p="/api/rooms/"+code;
  await ask(b,p+"/join",{});await ask(a,p+"/start",{});
  await ask(a,p+"/guess",{word:"尝试",roundNo:1});
  const query={mode:"room",roundNo:1,code,words:["尝试","命中"]};
  const snapshot=await overview();
  assert.deepEqual(await ask(a,"/api/history-scores",query),{scores:[88.12,null]});
  assert.deepEqual(await ask(b,"/api/history-scores",query),{scores:[null,null]});
  await ask(c,"/api/history-scores",query,409);
  assert.deepEqual(await overview(),snapshot);
});

test("browser review preserves concurrent inputs and never submits a new attempt",async()=>{
  const store=new Map(), scope={mode:"practice",roundId:"existing"};
  const list=[{w:"物品",score:48},{w:"搭配",score:0},{w:"已处理",score:52,revision:"4"}];
  const original={practice:{roundId:"existing",guesses:[...list,{w:"另一个标签页",score:20}]}};
  store.set("key",JSON.stringify(original));
  let n=0;
  const win={};
  runInNewContext(readFileSync(new URL("../score-history.js",import.meta.url),"utf8"),{
    window:win,document:{documentElement:{dataset:{scoreRevision:"4"}}},AbortSignal,
    localStorage:{getItem:k=>store.get(k),setItem:(k,v)=>store.set(k,v)},fetch:async(url,opts)=>{
      assert.equal(url,"/api/history-scores");
      assert.deepEqual(JSON.parse(opts.body),{...scope,words:["物品","搭配"]});
      n++;return Response.json({scores:[13.87,null]});
    }
  });
  await win.DoraScoreHistory.refresh(list,scope,"key",()=>true,()=>{});
  assert.equal(list[0].score,13.87);assert.equal(list[1].score,0);
  assert.deepEqual(JSON.parse(store.get("key")).practice.guesses.map(g=>g.score),[13.87,0,52,20]);
  await win.DoraScoreHistory.refresh(list,scope,"key",()=>true,()=>{});
  assert.equal(n,1);
});

test("trained V4 scores and game endpoints stay isolated from scoring experiments",{
  skip:!existsSync(new URL("../models/light.bin",import.meta.url))
},async t=>{
  const models=await engines({full:true,learned:true});
  const score=(target,word)=>models.learnedScore({word,targetId:data.lexicon.findIndex(r=>r.w===target)}).then(r=>r.score);
  assert.equal(await score("奶茶","椰果"),70.75);
  assert.equal(await score("奶茶","奶盖"),80.08);
  assert.equal(await score("奶茶","珍珠"),75.21);
  assert.equal(await score("奶茶","奶茶"),100);
  assert.equal(await score("博物馆","写字楼"),30.7);
  const service=createApp(models.legacyScore,{...models,rollout:()=>active,dbPath:":memory:",pickDaily:()=>data.lexicon.findIndex(e=>e.w==="跑步")});
  service.listen(0,home);await once(service,'listening');t.after(()=>service.close());
  const url="http://"+home+":"+service.address().port;
  const result=await (await fetch(url+"/api/score",{method:'POST',headers:{staffname:'testaccount','Content-Type':'application/json'},
    body:JSON.stringify({mode:'daily',date:dayAt(Date.now()),word:'短跑'})})).json();
  assert.equal(result.score,88.8);
  assert.doesNotMatch(JSON.stringify(result),/target|word|version|staffname|cosine/);
  for (const path of ["/api/targets","/data.js","/models/phrases.bin","/compare","/server/ranking/association-v4.onnx","/server/ranking/glosses.json","/server/ranking/references.f32"]) {
    assert.equal((await fetch(url+path)).status,404);
  }
});

test("an open shared race survives an engine switch and restart without duplicate seats or guesses",async t=>{
  const {request:ask,overview,start,configure,read}=await fixture(t);
  const a="oldhost",b="oldmember";
  configure(base);
  const {code}=await ask(a,"/api/rooms",{mode:"shared"});
  const path="/api/rooms/"+code;
  await ask(b,path+"/join",{});
  await ask(a,path+"/start",{});
  const first=await ask(a,path+"/guess",{word:"猜过",roundNo:1});
  assert.equal(first.score,11);
  const rows=()=>["rooms","room_players","room_guesses"].map(k=>read("SELECT * FROM "+k));
  const previous=rows(),stats=(await overview()).roomStats;
  configure(active);
  await start();
  const details=await ask(b,path);
  assert.equal(details.status,"racing");
  assert.equal(details.players.length,2);
  const check={mode:"room",words:["猜过","还没猜"],code,roundNo:1};
  assert.deepEqual((await ask(b,"/api/history-scores",check)).scores,[88.12,null]);
  await ask("unrelated","/api/history-scores",check,409);
  assert.deepEqual(rows(),previous);
  assert.deepEqual((await overview()).roomStats,stats);
  assert.equal((await ask(a,path+"/guess",{word:"猜过",roundNo:1})).duplicate,true);
  assert.equal((await ask(b,path+"/guess",{word:"继续",roundNo:1})).score,88.12);
  const end=await ask(a,path+"/guess",{word:"命中",roundNo:1});
  assert.equal(end.room.winner.guesses,2);
  const {summary}= (await overview()).roomStats;
  assert.deepEqual([summary.created,summary.entered,summary.rounds,summary.guesses,summary.finished],[1,2,1,3,1]);
});
