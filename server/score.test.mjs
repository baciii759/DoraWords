import test, { before, after } from "node:test";
import assert from "node:assert/strict";
import { once } from "node:events";
import data from "../data.js";
import { createScorer, isGuess } from "./scoring.mjs";
import { createApp } from "./http.mjs";

const targetId = data.lexicon.findIndex(entry => entry.w === "摊位");
let app, base, scorer;
before(async () => {
  scorer = await createScorer();
  app = createApp(scorer);
  app.listen(0, "127.0.0.1");
  await once(app, "listening");
  base = "http://127.0.0.1:" + app.address().port;
});
after(() => app?.close());

const send = (body, type = "application/json") => fetch(base + "/api/score", {
  method: "POST", headers: { "Content-Type": type }, body
});
async function score(word, id = targetId) {
  return scorer({ word, targetId: id });
}

test("keeps raw cosines and returns context-aware scores at two decimal places", async () => {
  const cases = [
    ["生意", 64.26, 0.5634], ["商店", 61.51, 0.5510], ["超市", 61.93, 0.5485],
    ["买菜", 86.16, 0.5406], ["菜市场", 87.21, 0.5378], ["顾客", 52.24, 0.5088],
    ["生活", 44.52, 0.4730], ["菜篮子", 79.92, 0.4694], ["生存", 40.25, 0.4530],
    ["生鲜", 39.40, 0.4214], ["公园", 33.20, 0.4193], ["生生不息", 21.31, 0.3607],
    ["生", 17.14, 0.3394], ["生命", 14.97, 0.3281], ["先生", 10.44, 0.3038]
  ];
  for (const [word, expected, cosine] of cases) {
    const result = await score(word);
    assert.equal(result.score, expected, word);
    assert.equal(result.exact, false);
    assert.equal(Number(result.cosine.toFixed(4)), cosine);
  }
  assert.deepEqual(await score("摊位"), { score: 100, exact: true, cosine: 1 });
});

test("scene associations outrank unrelated words with overlapping characters", async () => {
  const cases = [
    ["护照", "出国", "护士"], ["护照", "出国旅游", "护理"],
    ["熊猫", "竹子", "熊市"], ["足球", "射门", "足疗"],
    ["月饼", "莲蓉", "月票"], ["火锅", "毛肚", "火车"],
    ["地铁", "通勤", "地板"], ["生日", "吹蜡烛", "生产"],
    ["露营", "睡袋", "露珠"], ["马拉松", "号码布", "松鼠"],
    ["相机", "快门", "相声"], ["电影院", "爆米花", "电冰箱"],
    ["婚礼", "交换戒指", "礼貌"], ["端午节", "划龙舟", "端口"]
  ];
  for (const [target, positive, negative] of cases) {
    const id = data.lexicon.findIndex(e => e.w === target);
    const hit = await score(positive, id);
    const miss = await score(negative, id);
    assert.ok(hit.score > miss.score && hit.score < 100, target + ": " + positive + " > " + negative);
  }
  const passport = data.lexicon.findIndex(e => e.w === "护照");
  assert.ok((await score("出国", passport)).score > 70);
  assert.ok((await score("出国", passport)).score > (await score("学校", passport)).score);
  assert.equal((await score("护照", passport)).score, 100);
  assert.equal((await score("护照本", passport)).score, 99.99);
});

test("daily and random targets use the same indices", async () => {
  for (const entry of data.targets) {
    assert.equal((await score(entry.w, data.lexicon.indexOf(entry))).score, 100);
  }
  for (const [id, entry] of data.lexicon.entries()) {
    assert.ok(isGuess({ word: entry.w, targetId: id }));
  }
});

test("concurrent free-form guesses return consistent, bounded scores", async () => {
  const words = ["云端测试词", "清晨烟火气", "Hello7", "海边的清风"];
  const results = await Promise.all([...words, ...words].map(word => score(word)));
  assert.deepEqual(results.slice(0, words.length), results.slice(words.length));
  for (const { score: value, exact } of results) {
    assert.ok(!exact && Number(value.toFixed(2)) === value && value >= 0 && value <= 99.99);
  }
});

test("bad input is rejected before inference", async () => {
  for (const word of ["", "!", "含 空格", "a".repeat(13), null, {}, 8]) {
    assert.equal((await send(JSON.stringify({ word, targetId }))).status, 400);
  }
  for (const id of [-1, data.lexicon.length, 1.5, null, "2"]) {
    assert.equal((await send(JSON.stringify({ word: "测试", targetId: id }))).status, 400);
  }
  assert.equal((await send("{")).status, 400);
  assert.equal((await send("{}", "text/plain")).status, 415);
  assert.equal((await send("x".repeat(1025))).status, 413);
  assert.equal((await fetch(base + "/api/score")).status, 405);
});

test("frontend loads only local assets and server files are private", async () => {
  assert.deepEqual(await (await fetch(base + "/healthz")).json(), { status: "ready" });
  const index = await fetch(base + "/");
  assert.match(index.headers.get("content-security-policy"), /connect-src 'self'/);
  const html = await index.text();
  const script = html.match(/src="(app\.js[^"]*)"/)[1];
  const js = await (await fetch(base + "/" + script)).text();
  assert.match(js, /"\/api\/score"/);
  assert.doesNotMatch(html + js, /window\.WordSense|WORD_SENSE_DATA|targetId|getDailyTarget|getTarget\(|getRandomTargetPool/);
  const hints = await (await fetch(base + "/words.js")).text();
  assert.ok(hints.startsWith("window.DORA_SUGGESTIONS="));
  const names = new Set(data.lexicon.map(e=>e.w));
  const candidates = JSON.parse(hints.slice(hints.indexOf("=")+1,-1));
  assert.ok(candidates.length > 100 && candidates.every(w=>!names.has(w)));
  assert.doesNotMatch(html + js, /huggingface|jsdelivr|\.onnx|\.wasm|transformers/i);
  for (const path of ["/data.js", "/server/puzzles.mjs", "/models/bge-small-zh-v1.5/onnx/model_quantized.onnx", "/server/index.mjs", "/package.json", "/.git/config"]) {
    assert.equal((await fetch(base + path)).status, 404);
  }
});

test("startup does not preselect a game mode before the saved game is restored", async () => {
  const html = await (await fetch(base + "/")).text();
  const tabs = html.match(/<div class="mode-switch"[^>]*>[\s\S]*?<\/div>/)[0];
  assert.match(tabs, /^<div [^>]*\bhidden\b/);
  assert.doesNotMatch(tabs, /is-active|aria-selected="true"/);
  assert.match(html, /<main [^>]*\bhidden\b/);
});
