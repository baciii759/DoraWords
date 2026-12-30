import test from "node:test";
import assert from "node:assert/strict";
import { createHash, randomBytes } from "node:crypto";
import { once } from "node:events";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createAdmin } from "./admin.mjs";

const overview = "/api/admin/overview";
const paths = ["/admin", "/admin/", "/admin/admin.css", "/admin/admin.js", overview];
const login = "test" + randomBytes(5).toString("hex");
const staff = { staffname: login };

async function fixture(t, { configured = true, snapshot, proxyAddress = "127.0.0.1" } = {}) {
  const dir = await mkdtemp(join(tmpdir(), "dorawords-admin-"));
  const file = join(dir, "access.json");
  const clock = Date.now();
  const calls = [];
  const admin = createAdmin({
    accessFile: configured ? file : undefined,
    proxyAddress,
    now: () => clock,
    snapshot: snapshot || (time => {
      calls.push(time);
      return { time };
    })
  });
  const server = createServer((req, res) => {
    const handled = admin(req, res, req.url.split("?")[0]);
    assert.equal(typeof handled, "boolean");
    if (!handled) res.writeHead(204).end();
  });
  t.after(async () => {
    await new Promise(resolve => server.close(resolve));
    await rm(dir, { recursive: true, force: true });
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  async function request(path, headers = {}, method = "GET") {
    const response = await fetch("http://127.0.0.1:" + server.address().port + path, { method, headers });
    const body = await response.text();
    if (response.status !== 204) {
      assert.equal(response.headers.get("cache-control"), "no-store");
      assert.equal(response.headers.get("set-cookie"), null);
      const csp = response.headers.get("content-security-policy");
      assert.match(csp, /default-src 'self'/);
      assert.match(csp, /frame-ancestors 'none'/);
    }
    return { status: response.status, headers: response.headers, body };
  }
  const configure = (config = { login }) => writeFile(file, JSON.stringify(config));
  return { file, request, configure, calls, clock };
}

test("admin paths are disabled without a valid access file and unrelated routes pass through", async t => {
  const disabled = await fixture(t, { configured: false });
  for (const path of paths) assert.equal((await disabled.request(path, staff)).status, 404);
  for (const path of ["/", "/admin-config", "/admin/index.html", "/api/leaderboard"]) {
    assert.equal((await disabled.request(path)).status, 204);
  }
  const { file, request, calls } = await fixture(t);
  for (const contents of [null, "{", "{}", '{"login":"","devices":[]}',
    '{"login":"bad login"}', '{"login":123}', '{"login":["owner"]}']) {
    if (contents !== null) await writeFile(file, contents);
    for (const path of paths) assert.equal((await request(path, staff)).status, 404);
  }
  assert.deepEqual(calls, []);
});

test("no admin path accepts a missing or nonmatching login, even with an old approved cookie", async t => {
  const { request, configure, calls } = await fixture(t);
  const token = randomBytes(32).toString("hex");
  const id = createHash("sha256").update(token).digest("hex").slice(0, 32);
  const cookie = "__Host-dw_admin=" + token;
  await configure({ login, devices: [id] });
  for (const path of paths) {
    for (const headers of [
      {}, { cookie }, { staffname: "another", cookie }, { staffname: login.toUpperCase(), cookie },
      { staffname: login + ",other" }, { cookie: "staffname=" + login + "; __Host-dw_admin=invalid" }
    ]) {
      assert.equal((await request(path, headers)).status, 403);
      assert.equal((await request(path, headers, "HEAD")).status, 403);
    }
    assert.equal((await request(path + "?staffname=" + login)).status, 403);
  }
  assert.deepEqual(calls, []);
});

test("a direct connection cannot supply the owner's identity or the proxy's address", async t => {
  const proxyAddress = "192.0.2.10";
  const { request, configure, calls } = await fixture(t, { proxyAddress });
  await configure();
  for (const path of paths) {
    const result = await request(path, { ...staff, "x-forwarded-for": proxyAddress, "x-real-ip": proxyAddress });
    assert.equal(result.status, 403);
  }
  assert.deepEqual(calls, []);
});

test("the configured login works across browsers and the access file is rechecked on every request", async t => {
  const { request, configure, calls, clock, file } = await fixture(t);
  await configure();
  const response = await request(overview, staff);
  assert.equal(response.status, 200);
  assert.match(response.headers.get("content-type"), /^application\/json/);
  assert.deepEqual(JSON.parse(response.body), { time: clock });
  assert.deepEqual(calls, [clock]);
  for (const devices of [[], ["a".repeat(32)]]) {
    await configure({ login, devices });
    for (const headers of [staff, { ...staff, cookie: "__Host-dw_admin=invalid; dw_player=unrelated" }]) {
      for (const path of paths) {
        const result = await request(path, headers);
        assert.equal(result.status, 200);
        assert.doesNotMatch(result.body, /设备授权|设备编号/);
      }
    }
  }
  const head = await request(overview, staff, "HEAD");
  assert.equal(head.status, 200);
  assert.equal(head.body, "");
  const before = calls.length;
  await configure({ login: "replacement" });
  for (const path of paths) assert.equal((await request(path, staff)).status, 403);
  await rm(file);
  assert.equal((await request(overview, staff)).status, 404);
  assert.equal(calls.length, before);
});

test("the owner gets only the fixed admin assets and cannot submit writes", async t => {
  const { request, file, configure, calls } = await fixture(t);
  await configure();
  const original = await readFile(file, "utf8");
  for (const path of paths) {
    for (const method of ["POST", "PUT", "PATCH", "DELETE"]) {
      const response = await request(path, staff, method);
      assert.equal(response.status, 405);
      assert.equal(response.headers.get("allow"), "GET, HEAD");
    }
  }
  assert.deepEqual(calls, []);
  assert.equal(await readFile(file, "utf8"), original);
  for (const path of paths.slice(0, 4)) {
    const name = path.startsWith("/admin/admin.") ? path.slice(7) : "index.html";
    const type = { "index.html": "text/html", "admin.js": "text/javascript", "admin.css": "text/css" }[name];
    const response = await request(path, staff);
    assert.equal(response.status, 200);
    assert.equal(response.headers.get("content-type"), type + "; charset=utf-8");
    assert.equal(response.body, await readFile(new URL("../admin/" + name, import.meta.url), "utf8"));
    const head = await request(path, staff, "HEAD");
    assert.equal(head.status, 200);
    assert.equal(head.body, "");
  }
  assert.deepEqual(calls, []);
});

test("backend failures reveal no implementation details", async t => {
  const { request, configure } = await fixture(t, {
    snapshot() { throw new Error("private test error"); }
  });
  await configure();
  const response = await request(overview, staff);
  assert.equal(response.status, 503);
  assert.doesNotMatch(response.body, /private test error/);
});

test("private overview reports real daily activity, with no profile creation on reads", async t => {
  const { createApp } = await import("./http.mjs");
  const { dayAt } = await import("./leaderboard.mjs");
  const dir = await mkdtemp(join(tmpdir(), "dorawords-overview-"));
  const accessFile = join(dir, "access.json");
  await writeFile(accessFile, JSON.stringify({ login }));
  const clock = Date.parse("2026-12-29T08:00:00Z");
  const app = createApp(async () => ({ exact: false, score: 34, cosine: 0.42 }), {
    accessFile, now: () => clock, pickDaily: () => 0, dbPath: ":memory:"
  });
  app.listen(0,"127.0.0.1");
  await once(app, "listening");
  const base = "http://127.0.0.1:" + app.address().port;
  t.after(async () => {
    await new Promise(resolve=>app.close(resolve));
    await rm(dir,{recursive:true, force:true});
  });
  const get = async () => {
    const res = await fetch(base+overview,{ headers:staff });
    assert.equal(res.status,200);
    assert.equal(res.headers.get('set-cookie'),null);
    return res.json();
  };
  assert.equal((await get()).profileCount,0);
  assert.equal((await fetch(base + overview)).status, 403);
  assert.equal((await fetch(base + overview, { headers: { staffname: "another" } })).status, 403);
  const initial = await fetch(base + "/api/daily");
  assert.equal(initial.status, 200);
  const cookie = initial.headers.get("set-cookie").split(";")[0];
  await initial.json();
  async function post(path, body) {
    const response = await fetch(base + path, {
      method: "POST", headers: { "Content-Type": "application/json", cookie },
      body: JSON.stringify(body)
    });
    assert.equal(response.status, 200);
    return response.json();
  }
  const word = "联调私有测试";
  const { newlyUnlocked, ...daily } = await post("/api/score", { mode: "daily", date: dayAt(clock), word });
  assert.deepEqual(daily, { exact: false, score: 34, standing: null });
  assert.deepEqual(newlyUnlocked.map(item => item.id), ["daily-first"]);
  const { roundId } = await post("/api/practice", { action: "resume" });
  const practice = await post("/api/score", { mode: "practice", roundId, word });
  assert.deepEqual(practice, { exact: false, score: 34 });
  const value=await get();
  assert.equal(value.profileCount,1);
  assert.equal(value.participants.length,1);
  assert.equal(value.days.at(-1).guesses,1);
  assert.equal(value.days.at(-1).practiceGuesses,1);
  assert.doesNotMatch(JSON.stringify(value),/联调私有测试|fingerprint|browser_key/);
  assert.equal((await get()).profileCount,1);
});
