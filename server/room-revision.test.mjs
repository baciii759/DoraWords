import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp,rm,writeFile } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { DatabaseSync } from "node:sqlite";
import { openBoard } from "./leaderboard.mjs";
import { prepareRoomReview,roomCutoff } from "./room-revision.mjs";
const old={version:"association-v4",upgradeActive:true,rooms:true,practice:true};
const active={...old,version:"association-v5"};

test("old shared snapshots refresh for V5 without changing prior records or replaying private and finished games",async t=>{
  const tmp=await mkdtemp(join(tmpdir(),"dw-v5-transition-"));
  const path=join(tmp,"db.sqlite"),policy=join(tmp,'rollout.json');
  let now=Date.parse("2026-12-31T04:00:00Z"),config=old;
  const open=scores=>openBoard(path,now,undefined,()=>config,true,()=>now,scores);
  let board=open();
  t.after(async()=>{board?.close();await rm(tmp,{recursive:true,force:true})});
  const name="hostone",other="second",a=board.staffKey(name),b=board.staffKey(other);
  function start(mode){
   const code=board.rooms.create(a,{mode},name).room.code;
   assert.ok(board.rooms.join(code,b,{},other).room);
   now+=10;assert.ok(board.rooms.start(code,a,name).room);return code;
  }
  const commit=(code,w,val,exact=false)=>board.rooms.commitGuess(code,a,1,w,val,exact,++now,name);
  const done=start("shared");commit(done,"第一条",92);commit(done,"已结束",100,true);
  const solo=start("solo");commit(solo,"私有词",88);
  const code=start("shared");commit(code,"有记录",77);
  const prior=board.rooms.view(code,b).room;
  const calls=[];const scorer=async({word})=>{calls.push(word);return {score:word==="有记录"?0:84.53,exact:false}};
  const seed=await prepareRoomReview(path,now,scorer,new Map(),now);
  assert.deepEqual(calls,["有记录"]);
  commit(code,"交接前",20);now+=12;
  const cutoff=now;const first=board.rooms.view(code,b).room;
  const oldSummary=board.snapshot(now).roomStats;
  const stored=()=>{
    const reader=new DatabaseSync(path,{readOnly:true});
    try{return ['rooms','room_guesses','room_players','room_activity'].map(n=>reader.prepare("SELECT * FROM "+n).all())}
    finally{reader.close()}
  };
  const rows=stored();
  board.close();board=null;
  assert.equal(roomCutoff(policy),undefined);
  await writeFile(policy+".v5-rooms",String(cutoff));
  const scores=await prepareRoomReview(path,roomCutoff(policy),scorer,seed,now);
  assert.deepEqual(calls,["有记录","交接前"]);
  config=active;board=open(scores);
  const current=board.rooms.view(code,b).room;
  assert.notEqual(current.version,first.version);
  assert.equal(current.answer,null);
  assert.deepEqual(current.shared[0].history,[{word:"交接前",score:84.53},{word:"有记录",score:0}]);
  assert.deepEqual(board.rooms.view(done,b).room.shared[0].history.map(g=>g.score),[100,92]);
  assert.equal(board.rooms.view(solo,b).room.shared,null);
  assert.equal(board.rooms.view(code,board.staffKey('outsider')).error,'not_in_room');
  assert.equal(commit(code,"有记录",0).duplicate,true);
  assert.equal(commit(code,"有记录",0).score,0);
  assert.deepEqual(stored(),rows);
  assert.deepEqual(board.snapshot(now).roomStats,oldSummary);
  config=old;assert.deepEqual(board.rooms.view(code,b).room.shared,first.shared);
  config=active;
  assert.equal(commit(code,"新提交",75.61).room.shared[0].history[1].score,75.61);
  const win=commit(code,"命中了",100,true).room;
  assert.equal(win.winner.guesses,4);
  board.close();board=null;
  const after=await prepareRoomReview(path,cutoff,scorer,new Map(),++now);
  assert.equal(after.size,2);
  board=open(after);
  assert.deepEqual(board.rooms.view(code,a).room.shared,win.shared);
  board.rooms.rematch(code,a);board.rooms.start(code,a,name);
  assert.equal(board.rooms.commitGuess(code,a,2,"有记录",44.55,false,++now,name).room.shared[0].history[0].score,44.55);
  assert.ok(prior.version<first.version);
});
