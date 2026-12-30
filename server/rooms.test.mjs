import test from "node:test";
import assert from "node:assert/strict";
import { once } from "node:events";
import { DatabaseSync } from "node:sqlite";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createApp } from "./http.mjs";
import { openRooms } from "./rooms.mjs";
import data from "../data.js";

const WORDS = [data.lexicon[0].w, data.lexicon[1].w];

function fixture({ maxPlayers = 2 } = {}) {
  const db = new DatabaseSync(":memory:");
  db.exec(`
    CREATE TABLE players (
      id INTEGER PRIMARY KEY, browser_key TEXT NOT NULL UNIQUE, name TEXT NOT NULL
    );
    INSERT INTO players(id,browser_key,name) VALUES(1,'a','甲'),(2,'b','乙'),(3,'c','丙');
  `);
  let clock = Date.parse("2026-12-30T04:00:00.000Z");
  const accounts = new Map([
    ["a", { id: 1, name: "甲" }],
    ["b", { id: 2, name: "乙" }],
    ["c", { id: 3, name: "丙" }]
  ]);
  const rooms = openRooms(db, {
    now: () => clock,
    player: key => accounts.get(key),
    maxPlayers,
    chooseWord: excluded => WORDS.find(word => !excluded.includes(word))
  });
  return { db, rooms, advance: ms => { clock += ms; }, now: () => clock };
}

test("room creation returns a short code and hides the answer while waiting", () => {
  const { rooms, db } = fixture();
  const result = rooms.create("a");
  assert.match(result.room.code, /^[A-Z0-9]{6}$/);
  assert.equal(result.room.status, "waiting");
  assert.equal(result.room.host, true);
  assert.equal(result.room.roundNo, 1);
  assert.equal(result.room.answer, null);
  assert.equal(result.room.winner, null);
  assert.deepEqual(result.room.players.map(player => [player.name, player.host, player.you]), [["甲", true, true]]);
  const text = JSON.stringify(result.room);
  assert.ok(!text.includes(WORDS[0]) && !text.includes(WORDS[1]));
  assert.ok(!text.includes('"word"') && !text.includes("targetId"));
  assert.deepEqual(rooms.join("bad", "b"), { error: "invalid_code" });
  assert.deepEqual(rooms.join("ZZZZZZ", "b"), { error: "room_not_found" });
  db.close();
});

test("players join up to capacity and only the host can start with at least two players", () => {
  const { rooms, db } = fixture();
  const code = rooms.create("a").room.code;
  const joined = rooms.join(code.toLowerCase(), "b");
  assert.equal(joined.room.players.length, 2);
  assert.equal(joined.room.host, false);
  assert.equal(rooms.join(code, "c").error, "room_full");
  assert.equal(rooms.join(code, "b").room.players.length, 2);
  assert.equal(rooms.start(code, "b").error, "not_host");
  const started = rooms.start(code, "a");
  assert.equal(started.room.status, "racing");
  assert.equal(started.room.answer, null);
  assert.equal(started.room.winner, null);
  assert.equal(started.room.players.length, 2);
  assert.ok(started.room.players.every(player => player.guesses === 0));
  assert.equal(rooms.join(code, "c").error, "room_started");
  assert.equal(rooms.join(code, "b").room.status, "racing");
  assert.equal(rooms.start(code, "a").error, "room_started");
  assert.equal(JSON.stringify(started.room).includes('"word"'), false);
  db.close();
});

test("both players score against one target and the first exact guess wins atomically", () => {
  const { rooms, db, advance } = fixture();
  const code = rooms.create("a").room.code;
  rooms.join(code, "b");
  const started = rooms.start(code, "a").room;
  assert.equal(started.startedAt, rooms.view(code, "a").room.startedAt);
  const first = rooms.contextForGuess(code, "a", 1);
  const second = rooms.contextForGuess(code, "b", 1);
  assert.equal(first.targetId, second.targetId);
  assert.equal(first.targetId, data.lexicon.findIndex(entry => entry.w === WORDS[0]));

  advance(1000);
  const wrong = rooms.commitGuess(code, "a", 1, "无关词", 43.456, false);
  assert.equal(wrong.score, 43.46);
  assert.equal(wrong.exact, false);
  assert.equal(wrong.duplicate, false);
  assert.equal(wrong.room.players.find(player => player.you).guesses, 1);
  const version = wrong.room.version;
  const duplicate = rooms.commitGuess(code, "a", 1, "无关词", 10, false);
  assert.equal(duplicate.duplicate, true);
  assert.equal(duplicate.score, 43.46);
  assert.equal(duplicate.room.version, version);
  assert.equal(duplicate.room.players.find(player => player.you).guesses, 1);

  advance(1000);
  const win = rooms.commitGuess(code, "b", 1, WORDS[0], 100, true);
  assert.equal(win.exact, true);
  assert.equal(win.room.status, "finished");
  assert.equal(win.room.answer, WORDS[0]);
  assert.deepEqual(win.room.winner, { name: "乙", guesses: 1, durationMs: 2000, you: true });
  const aliceView = rooms.view(code, "a").room;
  assert.equal(aliceView.winner.you, false);
  assert.equal(aliceView.players.find(player => player.you).guesses, 1);
  assert.equal(aliceView.players.find(player => player.name === "乙").guesses, 1);

  const late = rooms.commitGuess(code, "a", 1, WORDS[0], 100, true);
  assert.equal(late.error, "room_finished");
  assert.equal(late.room.winner.name, "乙");
  assert.equal(rooms.contextForGuess(code, "a", 1).error, "room_finished");
  assert.equal(db.prepare("SELECT count(*) AS count FROM room_guesses").get().count, 0);
  db.close();
});

test("rematch resets the room and avoids repeating the previous answer", () => {
  const { rooms, db } = fixture();
  const code = rooms.create("a").room.code;
  rooms.join(code, "b");
  const firstStart = rooms.start(code, "a").room;
  const firstAnswer = rooms.contextForGuess(code, "b", 1).targetId;
  assert.equal(firstAnswer, 0);
  const win = rooms.commitGuess(code, "b", 1, WORDS[0], 100, true).room;
  assert.equal(win.winner.name, "乙");
  assert.equal(rooms.rematch(code, "b").error, "not_host");
  const waiting = rooms.rematch(code, "a").room;
  assert.equal(waiting.status, "waiting");
  assert.equal(waiting.roundNo, 2);
  assert.equal(waiting.answer, null);
  assert.equal(waiting.winner, null);
  assert.ok(waiting.players.every(player => player.guesses === 0));
  const secondStart = rooms.start(code, "a").room;
  assert.equal(secondStart.status, "racing");
  assert.equal(secondStart.roundNo, 2);
  assert.equal(rooms.contextForGuess(code, "a", 2).targetId, 1);
  assert.equal(rooms.contextForGuess(code, "a", 1).error, "round_changed");
  assert.ok(firstStart.startedAt <= secondStart.startedAt);
  db.close();
});

test("players can leave while waiting or finished, host transfers, and racing rooms stay intact", () => {
  const { rooms, db, advance } = fixture({ maxPlayers: 3 });
  const code = rooms.create("a").room.code;
  rooms.join(code, "b");
  assert.equal(rooms.leave(code, "b").left, true);
  assert.equal(rooms.leave(code, "b").error, "not_in_room");
  assert.equal(rooms.leave(code, "a").left, true);
  assert.equal(rooms.view(code, "a").error, "room_not_found");

  const next = rooms.create("a").room.code;
  rooms.join(next, "b");
  rooms.join(next, "c").error;
  rooms.start(next, "a");
  assert.equal(rooms.leave(next, "b").error, "room_busy");
  rooms.commitGuess(next, "c", 1, "无效", 20, false);
  advance(500);
  const won = rooms.commitGuess(next, "b", 1, WORDS[0], 100, true).room;
  assert.equal(won.winner.name, "乙");
  assert.equal(rooms.leave(next, "b").left, true);
  const withoutWinner = rooms.view(next, "a").room;
  assert.equal(withoutWinner.winner.name, "乙");
  assert.equal(withoutWinner.winner.you, false);
  assert.equal(rooms.leave(next, "a").left, true);
  const promoted = rooms.view(next, "c").room;
  assert.equal(promoted.host, true);
  const stale = rooms.create("c").room.code;
  advance(24 * 3600000 + 1);
  rooms.create("a");
  assert.equal(rooms.view(stale, "c").error, "room_not_found");
  db.close();
});

test("lobby lists public and private waiting rooms and private access needs password or invite", () => {
  const { rooms, db } = fixture({ maxPlayers: 3 });
  assert.deepEqual(rooms.create("a", { visibility: "secret", password: "4321" }), {
    error: "invalid_visibility"
  });
  assert.deepEqual(rooms.create("a", { visibility: "private", password: "123" }), {
    error: "invalid_password"
  });
  assert.deepEqual(rooms.create("a", { visibility: "private", password: "    " }), {
    error: "invalid_password"
  });

  const publicRoom = rooms.create("a").room;
  assert.equal(publicRoom.visibility, "public");
  assert.equal(publicRoom.inviteToken, null);
  const privateRoom = rooms.create("b", { visibility: "private", password: "房间密码 4321" }).room;
  assert.equal(privateRoom.visibility, "private");
  assert.match(privateRoom.inviteToken, /^[A-Za-z0-9_-]{24}$/);
  assert.ok(!JSON.stringify(privateRoom).includes("房间密码"));
  assert.ok(!JSON.stringify(privateRoom).includes("password"));

  const lobby = rooms.list();
  assert.equal(lobby.rooms.length, 2);
  const listedPrivate = lobby.rooms.find(room => room.code === privateRoom.code);
  const listedPublic = lobby.rooms.find(room => room.code === publicRoom.code);
  assert.equal(listedPrivate.visibility, "private");
  assert.equal(listedPrivate.hostName, "乙");
  assert.equal(listedPrivate.players, 1);
  assert.equal(listedPublic.visibility, "public");
  assert.equal(listedPublic.hostName, "甲");
  assert.ok(!JSON.stringify(lobby).includes(privateRoom.inviteToken));
  assert.ok(!JSON.stringify(lobby).includes("password"));

  assert.deepEqual(rooms.join(privateRoom.code, "a"), { error: "password_required" });
  assert.deepEqual(rooms.join(privateRoom.code, "a", { password: "" }), { error: "password_required" });
  assert.deepEqual(rooms.join(privateRoom.code, "a", { password: "错误密码" }), {
    error: "wrong_password"
  });
  assert.deepEqual(rooms.join(privateRoom.code, "a", { invite: "not-a-real-invite-token" }), {
    error: "invalid_invite"
  });
  assert.equal(rooms.join(privateRoom.code, "a", { password: "房间密码 4321" }).room.players.length, 2);
  assert.equal(rooms.join(privateRoom.code, "b").room.players.length, 2);
  assert.equal(
    rooms.join(privateRoom.code, "c", { invite: privateRoom.inviteToken }).room.players.length,
    3
  );
  assert.equal(rooms.join(publicRoom.code, "c").room.players.length, 2);

  rooms.start(privateRoom.code, "b");
  assert.equal(rooms.list().rooms.some(room => room.code === privateRoom.code), false);
  db.close();
});

test("solo rooms keep guesses private while shared rooms expose every player's probability table", () => {
  const { rooms, db } = fixture({ maxPlayers: 3 });
  assert.deepEqual(rooms.create("a", { mode: "team" }), { error: "invalid_mode" });

  const solo = rooms.create("a").room;
  assert.equal(solo.mode, "solo");
  assert.equal(solo.shared, null);
  rooms.join(solo.code, "b");
  rooms.start(solo.code, "a");
  rooms.commitGuess(solo.code, "a", 1, "甲的私密词", 37.5, false);
  const soloOtherView = rooms.view(solo.code, "b").room;
  assert.equal(soloOtherView.shared, null);
  assert.ok(!JSON.stringify(soloOtherView).includes("甲的私密词"));
  assert.equal(soloOtherView.players.find(player => player.name === "甲").guesses, 1);

  const shared = rooms.create("c", { mode: "shared" }).room;
  assert.equal(shared.mode, "shared");
  assert.ok(Array.isArray(shared.shared));
  assert.ok(shared.shared.every(player => player.history.length === 0));
  rooms.join(shared.code, "a");
  rooms.join(shared.code, "b");
  rooms.start(shared.code, "c");
  const scored = rooms.commitGuess(shared.code, "a", 1, "公开猜测词", 41.256, false);
  assert.equal(scored.room.shared.find(player => player.name === "甲").history[0].word, "公开猜测词");
  assert.equal(scored.room.shared.find(player => player.name === "甲").history[0].score, 41.26);
  const sharedOtherView = rooms.view(shared.code, "b").room;
  assert.equal(
    sharedOtherView.shared.find(player => player.name === "甲").history[0].word,
    "公开猜测词"
  );
  assert.equal((rooms.commitGuess(shared.code, "b", 1, WORDS[0], 100, true)).room.status, "finished");
  const settled = rooms.view(shared.code, "c").room;
  assert.equal(settled.winner.name, "乙");
  assert.equal(settled.shared.find(player => player.name === "乙").history[0].word, WORDS[0]);
  assert.equal(settled.shared.find(player => player.name === "甲").history[0].word, "公开猜测词");
  rooms.rematch(shared.code, "c");
  assert.ok(rooms.view(shared.code, "a").room.shared.every(player => player.history.length === 0));
  db.close();
});

test("old rooms expire and HTTP room matches reveal no answer before settlement", async t => {
  const dir = await mkdtemp(join(tmpdir(), "dorawords-rooms-"));
  const dbPath = join(dir, "board.sqlite");
  const now = Date.parse("2026-12-30T04:00:00.000Z");
  const targetId = data.lexicon.findIndex(entry => entry.w === "夏天");
  const score = async ({ word, targetId: id }) => {
    const exact = word === "房间答案";
    return { score: exact ? 100 : 33.3, cosine: exact ? 1 : 0.4, exact, targetId: id };
  };
  const server = createApp(score, { dbPath, now: () => now, pickDaily: () => targetId });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(async () => {
    if (server.listening) await new Promise(resolve => server.close(resolve));
    await rm(dir, { recursive: true, force: true });
  });
  const base = "http://127.0.0.1:" + server.address().port;
  function client() {
    let cookie = "";
    return async (path, body) => {
      const response = await fetch(base + path, {
        method: body === undefined ? "GET" : "POST",
        headers: { ...(cookie ? { cookie } : {}), ...(body === undefined ? {} : { "Content-Type": "application/json" }) },
        body: body === undefined ? undefined : JSON.stringify(body)
      });
      const issued = response.headers.get("set-cookie");
      if (issued) cookie = issued.split(";")[0];
      return { status: response.status, body: response.status === 204 ? null : await response.json() };
    };
  }
  const alice = client();
  const bob = client();
  const carol = client();
  const created = await alice("/api/rooms", {});
  assert.equal(created.status, 200);
  const code = created.body.code;
  assert.equal(created.body.answer, null);
  assert.equal((await alice(`/api/rooms/${code}/start`, {})).status, 409);
  assert.equal((await carol(`/api/rooms/${code}`)).status, 403);
  assert.equal((await carol(`/api/rooms/${code}/join`, {})).status, 200);
  const bobJoined = await bob(`/api/rooms/${code}/join`, {});
  assert.equal(bobJoined.status, 200);
  const bobName = bobJoined.body.players.find(player => player.you).name;
  assert.equal((await bob(`/api/rooms/${code}/start`, {})).status, 403);
  const started = await alice(`/api/rooms/${code}/start`, {});
  assert.equal(started.status, 200);
  assert.equal(started.body.status, "racing");
  assert.equal(started.body.answer, null);
  const alive = JSON.stringify(started.body);
  assert.ok(!alive.includes('"word"') && !alive.includes('"targetId"'));
  assert.equal((await bob(`/api/rooms/${code}/guess`, { word: "普通词", roundNo: 1 })).body.exact, false);
  const [aliceParallel, bobParallel] = await Promise.all([
    alice(`/api/rooms/${code}/guess`, { word: "并发甲", roundNo: 1 }),
    bob(`/api/rooms/${code}/guess`, { word: "并发乙", roundNo: 1 })
  ]);
  assert.equal(aliceParallel.status, 200);
  assert.equal(bobParallel.status, 200);
  assert.equal(aliceParallel.body.exact, false);
  assert.equal(bobParallel.body.exact, false);
  const polled = await alice(`/api/rooms/${code}`);
  assert.equal(polled.body.players.find(player => player.you).guesses, 1);
  assert.equal(polled.body.players.find(player => player.name === bobName).guesses, 2);
  assert.ok(!JSON.stringify(polled.body).includes("并发甲"));
  assert.ok(!JSON.stringify(polled.body).includes("并发乙"));
  const won = await alice(`/api/rooms/${code}/guess`, { word: "房间答案", roundNo: 1 });
  assert.equal(won.status, 200);
  assert.equal(won.body.exact, true);
  assert.equal(won.body.room.status, "finished");
  assert.equal(typeof won.body.room.answer, "string");
  assert.ok(won.body.room.answer.length > 0);
  assert.ok(!alive.includes(won.body.room.answer));
  assert.equal(won.body.room.winner.name, started.body.players.find(player => player.you).name);
  assert.equal(won.body.room.winner.you, true);
  const bobView = await bob(`/api/rooms/${code}`);
  assert.equal(bobView.body.winner.you, false);
  assert.equal(bobView.body.answer, won.body.room.answer);
  assert.equal((await bob(`/api/rooms/${code}/guess`, { word: "房间答案", roundNo: 1 })).status, 409);
  assert.equal((await bob(`/api/rooms/${code}/guess`, { word: "", roundNo: 1 })).status, 400);
  assert.equal((await bob(`/api/rooms/${code}/leave`, {})).status, 200);
  assert.equal((await alice(`/api/rooms/${code}/rematch`, {})).status, 200);
});

test("HTTP lobby includes private rooms but hides credentials until password or invite is supplied", async t => {
  const dir = await mkdtemp(join(tmpdir(), "dorawords-rooms-lobby-"));
  const dbPath = join(dir, "board.sqlite");
  const now = Date.parse("2026-12-30T04:00:00.000Z");
  const targetId = data.lexicon.findIndex(entry => entry.w === "夏天");
  const score = async () => ({ score: 12.5, cosine: 0.3, exact: false, targetId });
  const server = createApp(score, { dbPath, now: () => now, pickDaily: () => targetId });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(async () => {
    if (server.listening) await new Promise(resolve => server.close(resolve));
    await rm(dir, { recursive: true, force: true });
  });
  const base = "http://127.0.0.1:" + server.address().port;
  function client() {
    let cookie = "";
    return async (path, body) => {
      const response = await fetch(base + path, {
        method: body === undefined ? "GET" : "POST",
        headers: { ...(cookie ? { cookie } : {}), ...(body === undefined ? {} : { "Content-Type": "application/json" }) },
        body: body === undefined ? undefined : JSON.stringify(body)
      });
      const issued = response.headers.get("set-cookie");
      if (issued) cookie = issued.split(";")[0];
      return { status: response.status, body: response.status === 204 ? null : await response.json() };
    };
  }
  const alice = client();
  const bob = client();
  const carol = client();
  const dave = client();

  assert.equal((await alice("/api/rooms", { visibility: "secret" })).status, 400);
  assert.equal((await alice("/api/rooms", { visibility: "private", password: "12" })).status, 400);
  const publicRoom = (await alice("/api/rooms", { visibility: "public" })).body;
  const privateRoom = (await bob("/api/rooms", { visibility: "private", password: "open-sesame" })).body;
  assert.equal(privateRoom.visibility, "private");
  assert.match(privateRoom.inviteToken, /^[A-Za-z0-9_-]{24}$/);

  const lobby = await carol("/api/rooms");
  assert.equal(lobby.status, 200);
  assert.deepEqual(
    new Set(lobby.body.rooms.map(room => room.code)),
    new Set([publicRoom.code, privateRoom.code])
  );
  const listed = lobby.body.rooms.find(room => room.code === privateRoom.code);
  assert.equal(listed.visibility, "private");
  assert.equal(typeof listed.hostName, "string");
  assert.ok(listed.hostName.length > 0);
  assert.equal(listed.players, 1);
  assert.ok(!JSON.stringify(lobby.body).includes(privateRoom.inviteToken));
  assert.ok(!JSON.stringify(lobby.body).includes("open-sesame"));
  assert.ok(!JSON.stringify(lobby.body).includes("password"));

  assert.equal((await carol("/api/rooms/" + privateRoom.code)).status, 403);
  assert.equal((await carol(`/api/rooms/${privateRoom.code}/join`, {})).body.error, "password_required");
  assert.equal((await carol(`/api/rooms/${privateRoom.code}/join`, { password: "nope" })).status, 403);
  assert.equal((await carol(`/api/rooms/${privateRoom.code}/join`, { password: "nope" })).body.error, "wrong_password");
  assert.equal((await carol(`/api/rooms/${privateRoom.code}/join`, { invite: "bad-token" })).body.error, "invalid_invite");
  const byPassword = await carol(`/api/rooms/${privateRoom.code}/join`, { password: "open-sesame" });
  assert.equal(byPassword.status, 200);
  assert.equal(byPassword.body.visibility, "private");
  const byInvite = await dave(`/api/rooms/${privateRoom.code}/join`, { invite: privateRoom.inviteToken });
  assert.equal(byInvite.status, 200);
  assert.equal(byInvite.body.players.length, 3);
  assert.equal((await dave(`/api/rooms/${publicRoom.code}/join`, {})).status, 200);
  assert.equal((await alice("/api/rooms/" + publicRoom.code)).body.players.length, 2);
});
