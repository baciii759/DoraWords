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

async function fixture(t, { configured = true, snapshot } = {}) {
  const dir = await mkdtemp(join(tmpdir(), "dorawords-admin-"));
  const file = join(dir, "access.json");
  const clock = Date.now();
  const calls = [];
  const admin = createAdmin({
    accessFile: configured ? file : undefined,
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
      const csp = response.headers.get("content-security-policy");
      assert.match(csp, /default-src 'self'/);
      assert.match(csp, /frame-ancestors 'none'/);
    }
    return { status: response.status, headers: response.headers, body };
  }
  const configure = devices => writeFile(file, JSON.stringify({ login, devices }));
  async function register() {
    const page = await request("/admin", staff);
    assert.equal(page.status, 200);
    const issued = page.headers.get("set-cookie");
    assert.match(issued, /^__Host-dw_admin=[0-9a-f]{64};/);
    for (const flag of ["HttpOnly", "Secure", "Path=/", "SameSite=Lax", "Max-Age=7776000"]) {
      assert.ok(issued.split("; ").includes(flag));
    }
    assert.doesNotMatch(issued, /Domain=/i);
    const cookie = issued.split(";")[0];
    const token = cookie.split("=")[1];
    const id = createHash("sha256").update(token).digest("hex").slice(0, 32);
    assert.ok(page.body.includes(id));
    assert.ok(!page.body.includes(token));
    assert.ok(!page.body.includes(login));
    return { cookie, id, token };
  }
  return { file, request, configure, register, calls, clock };
}

test("admin paths are disabled without a valid access file and unrelated routes pass through", async t => {
  const disabled = await fixture(t, { configured: false });
  for (const path of paths) assert.equal((await disabled.request(path, staff)).status, 404);
  for (const path of ["/", "/admin-config", "/admin/index.html", "/api/leaderboard"]) {
    assert.equal((await disabled.request(path)).status, 204);
  }
  const { file, request, calls } = await fixture(t);
  for (const contents of [null, "{", "{}", '{"login":"","devices":[]}',
    JSON.stringify({ login, devices: "all" }), JSON.stringify({ login, devices: ["bad"] })]) {
    if (contents !== null) await writeFile(file, contents);
    const page = await request("/admin/", staff);
    assert.equal(page.status, 404);
    assert.equal(page.headers.get("set-cookie"), null);
    assert.equal((await request(overview, staff)).status, 404);
  }
  assert.deepEqual(calls, []);
});

test("only a matching login on GET can request a device number, without reading metrics", async t => {
  const { request, configure, register, calls } = await fixture(t);
  await configure([]);
  for (const path of paths) {
    const anonymous = await request(path);
    assert.equal(anonymous.status, 403);
    assert.equal(anonymous.headers.get("set-cookie"), null);
    const head = await request(path, staff, "HEAD");
    assert.equal(head.status, 403);
    assert.equal(head.headers.get("set-cookie"), null);
  }
  const { id, cookie } = await register();
  assert.notEqual((await register()).id, id);
  const pending = await request("/admin/", { ...staff, cookie });
  assert.ok(pending.body.includes(id));
  assert.equal(pending.headers.get("set-cookie"), null);
  for (const path of paths.slice(2)) {
    assert.equal((await request(path, staff)).status, 403);
    assert.equal((await request(path, { ...staff, cookie })).status, 403);
  }
  assert.deepEqual(calls, []);
});

test("access requires both the exact login and the approved, independent browser cookie", async t => {
  const { request, configure, register, calls, clock, file } = await fixture(t);
  await configure([]);
  const { id, cookie, token } = await register();
  const other = await register();
  await configure([id]);
  for (const headers of [
    { cookie }, { staffname: login.toUpperCase(), cookie }, { staffname: login + ",other", cookie },
    { ...staff, cookie: other.cookie }, { ...staff, cookie: "dw_player=" + token },
    { ...staff, cookie: "__Host-dw_admin=" + id }, { ...staff, cookie: cookie + "; " + other.cookie }
  ]) {
    assert.equal((await request(overview, headers)).status, 403);
  }
  assert.deepEqual(calls, []);
  const approved = { ...staff, cookie: "dw_player=unrelated; " + cookie };
  const response = await request(overview, approved);
  assert.equal(response.status, 200);
  assert.match(response.headers.get("content-type"), /^application\/json/);
  assert.deepEqual(JSON.parse(response.body), { time: clock });
  assert.deepEqual(calls, [clock]);
  await configure([]);
  assert.equal((await request(overview, approved)).status, 403);
  assert.ok((await request("/admin", approved)).body.includes(id));
  await rm(file);
  assert.equal((await request(overview, approved)).status, 404);
  assert.deepEqual(calls, [clock]);
});

test("approved users get only the fixed admin assets and cannot submit writes", async t => {
  const { request, file, configure, register, calls } = await fixture(t);
  await configure([]);
  const { id, cookie } = await register();
  await configure([id]);
  const approved = { ...staff, cookie };
  const original = await readFile(file, "utf8");
  for (const path of paths) {
    for (const method of ["POST", "PUT", "PATCH", "DELETE"]) {
      const response = await request(path, approved, method);
      assert.equal(response.status, 405);
      assert.equal(response.headers.get("allow"), "GET, HEAD");
      assert.equal(response.headers.get("set-cookie"), null);
    }
  }
  assert.deepEqual(calls, []);
  assert.equal(await readFile(file, "utf8"), original);
  for (const path of paths.slice(0, 4)) {
    const name = path.startsWith("/admin/admin.") ? path.slice(7) : "index.html";
    const type = { "index.html": "text/html", "admin.js": "text/javascript", "admin.css": "text/css" }[name];
    const response = await request(path, approved);
    assert.equal(response.status, 200);
    assert.equal(response.headers.get("content-type"), type + "; charset=utf-8");
    assert.equal(response.body, await readFile(new URL("../admin/" + name, import.meta.url), "utf8"));
    const head = await request(path, approved, "HEAD");
    assert.equal(head.status, 200);
    assert.equal(head.body, "");
  }
  assert.deepEqual(calls, []);
});

test("backend failures reveal no implementation details", async t => {
  const { request, configure, register } = await fixture(t, {
    snapshot() { throw new Error("private test error"); }
  });
  await configure([]);
  const { id, cookie } = await register();
  await configure([id]);
  const response = await request(overview, { ...staff, cookie });
  assert.equal(response.status, 503);
  assert.doesNotMatch(response.body, /private test error/);
});

test("private overview reports real daily activity, with no profile creation on reads", async t => {
  const { createApp } = await import("./http.mjs");
  const { targetFor, dayAt } = await import("./leaderboard.mjs");
  const dir = await mkdtemp(join(tmpdir(), "dorawords-overview-"));
  const accessFile = join(dir, "access.json");
  const key = randomBytes(32).toString("hex");
  const approved = createHash("sha256").update(key).digest("hex").slice(0,32);
  await writeFile(accessFile,JSON.stringify({login,devices:[approved]}));
  const adminHeaders = {...staff,cookie:"__Host-dw_admin="+key};
  const app = createApp(async () => ({ exact:false, score:34, cosine:0.42 }), {accessFile});
  app.listen(0,"127.0.0.1");
  await once(app, "listening");
  const base = "http://127.0.0.1:" + app.address().port;
  t.after(async () => {
    await new Promise(resolve=>app.close(resolve));
    await rm(dir,{recursive:true, force:true});
  });
  const get = async () => {
    const res = await fetch(base+overview,{ headers:adminHeaders });
    assert.equal(res.status,200);
    assert.equal(res.headers.get('set-cookie'),null);
    return res.json();
  };
  assert.equal((await get()).profileCount,0);
  assert.equal((await fetch(base+overview,{headers:staff})).status,403);
  assert.equal((await fetch(base+overview,{headers:{cookie:adminHeaders.cookie}})).status,403);
  const date=dayAt(Date.now());
  for (const mode of ["daily","practice"]) {
    const response=await fetch(base+"/api/score",{
      method:"POST",headers:{"Content-Type":"application/json"},
      body:JSON.stringify({mode,date,word:"联调私有测试",targetId:targetFor(date)})
    });
    assert.equal(response.status,200);
  }
  const value=await get();
  assert.equal(value.profileCount,1);
  assert.equal(value.participants.length,1);
  assert.equal(value.days.at(-1).guesses,1);
  assert.equal(value.days.at(-1).practiceGuesses,1);
  assert.doesNotMatch(JSON.stringify(value),/联调私有测试|fingerprint|browser_key/);
  assert.equal((await get()).profileCount,1);
});
