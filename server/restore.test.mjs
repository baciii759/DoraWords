import test from "node:test";
import assert from "node:assert/strict";
import { once } from "node:events";
import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";
import { webcrypto } from "node:crypto";
import { setImmediate as nextTurn, setTimeout as delay } from "node:timers/promises";
import { createApp } from "./http.mjs";
import { dayAt } from "./leaderboard.mjs";
import data from "../data.js";

const client = readFileSync(new URL("../app.js",import.meta.url),"utf8");
const date = dayAt(Date.now());
const stateKey = "word-sense-game-v4";

function legacyStore() {
  const game = {
    mode:"daily",
    daily:{date, target:"秋天", guesses:[{w:"旅行",score:52.14}]},
    practice:{target:"夏天", guesses:[{w:"冬天",score:65.8}]},
    recent:["夏天","飞机"]
  };
  return new Map([
    ["word-sense-game-v3",JSON.stringify(game)],
    ["word-sense-stats-v3",JSON.stringify({wins:2,played:2,totalGuesses:8,best:3})]
  ]);
}

// Run the shipped client with isolated storage and a minimal DOM.
function boot(store, request, failStorage = false, suggestions = []) {
  const nodes = new Map();
  function node(name) {
    if (!nodes.has(name)) nodes.set(name,{
      value:"", style:{setProperty(){}}, dataset:{},
      classList:{add(){},remove(){},toggle(){}},
      handlers:{},
      addEventListener(type, handler) { this.handlers[type]=handler; },
      setAttribute(){},removeAttribute(){},focus(){},select(){},
      querySelector:node,querySelectorAll:()=>[]
    });
    return nodes.get(name);
  }
  const document={querySelector:node,querySelectorAll:()=>[],addEventListener(){}};
  const window={
    DORA_SUGGESTIONS: suggestions,
    crypto:webcrypto,matchMedia:()=>({matches:false}),addEventListener(){},
    setTimeout(){},clearTimeout(){},
    localStorage:{
      getItem:key=>store.get(key) ?? null,
      setItem(key,value) {
        if (failStorage) throw Error("Out of space");
        store.set(key,value);
      },
      removeItem:key=>store.delete(key)
    }
  };
  runInNewContext(client, {document,window,fetch:request,TextEncoder,AbortSignal,btoa});
  assert.equal(window.WordSense,undefined);
  assert.equal(window.WORD_SENSE_DATA,undefined);
  return node;
}

for (const mode of ["daily", "practice"]) {
  test(`${mode}: repeating a normalized guess immediately shows its original score without another attempt`, async () => {
    const other = mode === "daily" ? "practice" : "daily";
    const initial = { mode, daily: { date }, practice: { roundId: "round" } };
    initial[other].guesses = [{ w: "AI", score: 98 }];
    const store = new Map([[stateKey, JSON.stringify(initial)]]);
    const scored = [];
    const node = boot(store, async (path, options) => {
      if (path === "/api/daily") return Response.json({ date, me: null, guesses: 3 });
      if (path === "/api/practice") return Response.json({ roundId: "round" });
      assert.equal(path, "/api/score");
      const { word } = JSON.parse(options.body);
      scored.push(word);
      const score = word === "AI" ? 12.34 : 75.6;
      return Response.json({ score, exact: false, guesses: 3 + scored.length });
    });
    const input = node("#guessInput");
    function submit(word) {
      input.value = word;
      input.handlers.input();
      assert.equal(node("#submitButton").disabled, false);
      node("#guessForm").handlers.submit({ preventDefault() {} });
    }
    await nextTurn();
    submit("AI");
    await nextTurn();
    submit("电脑");
    await nextTurn();
    assert.equal(node("#latestWord").textContent, "电脑");
    const before = JSON.parse(store.get(stateKey))[mode].guesses;
    assert.equal(before.length, 2);
    submit(" a　i！");
    assert.equal(input.value, "");
    assert.equal(node("#latestWord").textContent, "AI");
    assert.equal(node("#latestScore").textContent, "12.34");
    assert.equal(node("#bestWord").textContent, "电脑");
    assert.equal(node("#bestScore").textContent, "75.60");
    assert.equal(node("#guessCount").textContent, mode === "daily" ? "5" : "2");
    await nextTurn();
    assert.deepEqual(scored, ["AI", "电脑"]);
    assert.deepEqual(JSON.parse(store.get(stateKey))[mode].guesses, before);
    submit("芯片");
    await nextTurn();
    assert.deepEqual(scored, ["AI", "电脑", "芯片"]);
    assert.equal(node("#latestWord").textContent, "芯片");
    assert.equal(node("#guessCount").textContent, mode === "daily" ? "6" : "3");
  });
}

test("restored guesses show their score as the first suggestion and can be selected without scoring", async () => {
  const store = new Map([[stateKey, JSON.stringify({
    mode: "practice",
    practice: { roundId: "saved", guesses: [{ w: "海", score: 0 }, { w: "海边", score: 72.3 }] }
  })]]);
  const requests = [];
  const node = boot(store, async path => {
    requests.push(path);
    return Response.json({ roundId: "saved" });
  }, false, ["海", "海边", "海洋"]);
  await nextTurn();
  const input = node("#guessInput");
  const list = node("#suggestions");
  input.value = "海";
  input.handlers.input();
  assert.match(list.innerHTML, /海<\/span>.*0\.00%.*海洋/);
  assert.equal(list.innerHTML.match(/>海<\/span>/g).length, 1);
  list.handlers.click({ target: { closest: () => ({ dataset: { suggestionIndex: "0" } }) } });
  assert.equal(list.hidden, true);
  assert.equal(node("#latestScore").textContent, "0.00");
  assert.equal(node("#bestScore").textContent, "72.30");
  assert.equal(node("#guessCount").textContent, "2");
  assert.deepEqual(requests, ["/api/practice"]);
});

test("v3 migration imports the existing practice game and preserves guesses, mode and statistics", async t => {
  let scoreCalls=0;
  const server=createApp(async ({word,targetId})=>{
    scoreCalls++;
    const exact=word===data.lexicon[targetId].w;
    return {exact,score:exact?100:20};
  });
  server.listen(0,"127.0.0.1");
  await once(server,"listening");
  t.after(()=>server.close());
  const base="http://127.0.0.1:"+server.address().port;
  const home=await fetch(base+"/");
  const cookie=home.headers.get("set-cookie").split(";")[0];
  const messages=[];
  const request=async (path,opts={})=>{
    if (opts.body) messages.push(opts.body);
    const res=await fetch(base+path,{...opts,headers:{...opts.headers,cookie}});
    messages.push(await res.clone().text());
    return res;
  };
  const store=legacyStore();
  const node=boot(store,request);
  for(let i=0;i<250 && !store.has(stateKey);i++) await delay(20);
  assert.ok(store.has(stateKey));
  assert.equal(scoreCalls,0);
  assert.equal(store.has("word-sense-game-v3"),false);
  assert.equal(store.has("word-sense-stats-v3"),false);
  const saved=JSON.parse(store.get(stateKey));
  assert.equal(saved.mode,"daily");
  assert.deepEqual(saved.daily.guesses,[{w:"旅行",score:52.14}]);
  assert.deepEqual(saved.practice.guesses,[{w:"冬天",score:65.8}]);
  assert.equal(JSON.parse(store.get("word-sense-stats-v4")).totalGuesses,8);
  assert.match(node("#puzzleMetaText").textContent,/今日题目/);
  assert.doesNotMatch([...store.values(),...messages].join(""), /秋天|夏天|"target"|"targetId"|"recent"/);
  const res=await request("/api/score", {method:"POST", headers:{"Content-Type":"application/json"},
    body:JSON.stringify({mode:"practice",roundId:saved.practice.roundId,word:"夏天"})});
  const result=await res.json();
  assert.equal(result.exact,true);
  assert.equal(result.score,100);
  assert.ok(result.newlyUnlocked.some(item=>item.id==="one-shot"));
});

test("migration keeps the old save intact if the network or local storage fails", async()=>{
  for (const failStorage of [true,false]) {
    const store=legacyStore();
    const initial=new Map(store);
    const request=async path => {
      if (path==="/api/daily") return Response.json({date,me:null});
      if (!failStorage) return new Response(null,{status:503});
      if (path==="/api/migration-key") {
        const { migrationPublicKey }=await import("./puzzles.mjs");
        return Response.json({publicKey:migrationPublicKey()});
      }
      return Response.json({roundId:"synthetic"});
    };
    const node=boot(store,request,failStorage);
    for (let i=0;i<150 && !node("#toast").textContent;i++) await delay(20);
    assert.match(node("#toast").textContent,/保留/);
    assert.deepEqual(store,initial);
  }
});

test("the result summary only shows guesses and daily streak while the game still shows best probability", () => {
  const result = client.slice(client.indexOf("function buildResultContent"),client.indexOf("function openResultModal"));
  assert.equal(result.match(/class="result-summary__item"/g).length,2);
  assert.match(result,/使用次数/);
  assert.match(result,/每日连胜/);
  assert.doesNotMatch(result,/最高概率/);
  assert.match(client,/dom\.bestScore\.textContent = probability\(best\.score\)/);
  const css = readFileSync(new URL("../styles.css",import.meta.url),"utf8");
  assert.match(css,/\.result-summary\s*\{[^}]*grid-template-columns:\s*repeat\(2,\s*minmax\(0,\s*1fr\)\)/);
});
