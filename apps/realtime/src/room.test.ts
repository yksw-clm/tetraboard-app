import { createHash, randomBytes } from "node:crypto";
import { abortAllDurableObjects, evictDurableObject, runInDurableObject } from "cloudflare:test";
import { exports } from "cloudflare:workers";
import { afterEach, describe, expect, it } from "vitest";
import type { ClientMessage, CreateRoom, ServerMessage, Snapshot } from "./protocol.ts";
import type { Room } from "./room.ts";

const host = "https://example.test";
const profile = { name: "花子", icon: "cat-1" };
const settings = { game: {}, clock: { type: "increment", mainMs: 60_000, incrementMs: 0 } };
const key = () => randomBytes(32).toString("base64url");
const sockets = new Set<WebSocket>();

afterEach(() => {
  for (const socket of sockets) {
    if (socket.readyState === WebSocket.OPEN) socket.close(1000);
  }
  sockets.clear();
});

function post(input: Partial<CreateRoom> = {}) {
  return exports.default.fetch(host + "/rooms", {
    method: "POST",
    body: JSON.stringify({
      game: "reversi",
      settings,
      seatCount: 2,
      key: key(),
      profile,
      ...input,
    }),
  });
}

async function create() {
  const owner = key();
  const response = await post({ key: owner });
  expect(response.status).toBe(201);
  const { room } = await response.json<{ room: string }>();
  expect(room).toMatch(/^[A-Za-z0-9_-]{16}$/);
  return { room, owner, stub: exports.Room.getByName(room) };
}

type Packet = MessageEvent | CloseEvent;

async function connect(room: string) {
  const response = await exports.default.fetch(host + "/rooms/" + room, {
    headers: { Upgrade: "websocket" },
  });
  expect(response.status).toBe(101);
  const socket = response.webSocket!;
  const queue: Packet[] = [];
  let waiting = Promise.withResolvers<void>();
  const receive = (packet: Packet) => {
    queue.push(packet);
    waiting.resolve();
  };
  socket.addEventListener("message", receive);
  socket.addEventListener("close", receive);
  socket.accept();
  sockets.add(socket);

  async function next() {
    if (queue.length === 0) await waiting.promise;
    const packet = queue.shift()!;
    if (queue.length === 0) waiting = Promise.withResolvers<void>();
    return packet;
  }

  const send = (request: ClientMessage) => socket.send(JSON.stringify(request));

  async function message(): Promise<ServerMessage> {
    const packet = await next();
    expect(packet.type).toBe("message");
    return JSON.parse((packet as MessageEvent).data as string) as ServerMessage;
  }

  return {
    socket,
    send,
    message,
    async snapshot(): Promise<Snapshot> {
      const result = await message();
      expect(result.type).toBe("snapshot");
      return result as Snapshot;
    },
    async closed(code: number) {
      const packet = await next();
      expect(packet.type).toBe("close");
      expect((packet as CloseEvent).code).toBe(code);
    },
    next,
  };
}

async function enter(room: string, id = key()) {
  const client = await connect(room);
  client.send({ type: "enter", key: id });
  return { ...client, initial: await client.snapshot() };
}

describe("作成", () => {
  it("作成と同時に席につく", async () => {
    const { room, owner } = await create();
    const observer = await enter(room);
    expect(observer.initial).toMatchObject({
      you: "spectator",
      players: [{ profile, connected: false }],
    });
    const client = await enter(room, owner);
    expect(client.initial).toMatchObject({ you: 0, players: [{ profile, connected: true }] });
    expect((await observer.snapshot()).players[0].connected).toBe(true);
  });

  it.each([
    { game: "unknown" },
    { game: "constructor" },
    { settings: { ...settings, game: null } },
    { seatCount: 3 },
    { key: "bad" },
    { profile: { ...profile, name: " " } },
    { profile: { ...profile, icon: "!" } },
  ])("不正な入力を断る %j", async (input) => {
    expect((await post(input)).status).toBe(400);
  });

  it("壊れた JSON を断る", async () => {
    const response = await exports.default.fetch(host + "/rooms", { method: "POST", body: "{" });
    expect(response.status).toBe(400);
  });

  it.each([
    { type: "increment", mainMs: 60_000, incrementMs: 0 },
    { type: "increment", mainMs: 3_600_000, incrementMs: 0 },
    { type: "increment", mainMs: 60_000, incrementMs: 1_000 },
    { type: "increment", mainMs: 3_600_000, incrementMs: 60_000 },
    { type: "byoyomi", mainMs: 60_000, periodMs: 5_000 },
    { type: "byoyomi", mainMs: 3_600_000, periodMs: 300_000 },
    { type: "byoyomi", mainMs: 0, periodMs: 5_000 },
    { type: "byoyomi", mainMs: 0, periodMs: 300_000 },
  ])("持ち時間の端を通す %j", async (clock) => {
    expect((await post({ settings: { game: {}, clock } })).status).toBe(201);
  });

  it.each([
    { type: "increment", mainMs: 59_999, incrementMs: 0 },
    { type: "increment", mainMs: 3_600_001, incrementMs: 0 },
    { type: "increment", mainMs: 60_000, incrementMs: 999 },
    { type: "increment", mainMs: 60_000, incrementMs: 60_001 },
    { type: "byoyomi", mainMs: 59_999, periodMs: 5_000 },
    { type: "byoyomi", mainMs: 3_600_001, periodMs: 5_000 },
    { type: "byoyomi", mainMs: 60_000, periodMs: 4_999 },
    { type: "byoyomi", mainMs: 60_000, periodMs: 300_001 },
    { type: "byoyomi", mainMs: 0, periodMs: 4_999 },
    { type: "byoyomi", mainMs: 0, periodMs: 300_001 },
    undefined,
  ])("範囲外や時計なしを断る %j", async (clock) => {
    expect((await post({ settings: { game: {}, clock } })).status).toBe(400);
  });
});

it("知らない番号に接続しても表を作らない", async () => {
  const room = randomBytes(12).toString("base64url");
  await (await connect(room)).closed(4404);
  await runInDurableObject(exports.Room.getByName(room), (_instance, { storage }) => {
    expect(
      storage.sql.exec("SELECT name FROM sqlite_master WHERE type = 'table'").toArray(),
    ).toEqual([]);
    expect(storage.kv.get("room")).toBeUndefined();
  });
});

it("参加順に座り、満席は観戦でき、名前だけ変えられる", async () => {
  const { room, owner } = await create();
  const first = await enter(room, owner);
  const second = await enter(room);
  const third = await enter(room);
  const other = { ...profile, icon: "unknown-icon" };
  second.send({ type: "sit", profile: other });
  expect(await second.snapshot()).toMatchObject({
    you: 1,
    players: [{ profile }, { profile: other }],
  });
  expect((await first.snapshot()).players.map((p) => p.profile)).toEqual([profile, other]);
  expect((await third.snapshot()).you).toBe("spectator");

  third.send({ type: "sit", profile });
  expect(await third.message()).toEqual({ type: "rejected", request: "sit", reason: "full" });

  const renamed = { name: "  e\u0301　 𠮷𠮷𠮷𠮷𠮷𠮷𠮷𠮷𠮷𠮷  ", icon: other.icon };
  const normalized = { name: "é 𠮷𠮷𠮷𠮷𠮷𠮷𠮷𠮷𠮷𠮷", icon: other.icon };
  second.send({ type: "sit", profile: renamed });
  expect(await second.snapshot()).toMatchObject({
    you: 1,
    players: [{ profile }, { profile: normalized }],
  });
  expect((await first.snapshot()).players.map((p) => p.profile)).toEqual([profile, normalized]);
  expect((await third.snapshot()).players[1].profile).toEqual(normalized);

  for (const name of [
    "𠮷".repeat(13),
    "",
    "  ",
    "a\nb",
    "a\u202Eb",
    "a\u2028b",
    "a\u200Db",
    "\u0301",
  ]) {
    second.send({ type: "sit", profile: { ...other, name } });
    expect(await second.message()).toEqual({
      type: "rejected",
      request: "sit",
      reason: "invalid_profile",
    });
  }
  second.send({ type: "sit", profile: { ...other, icon: "🐈" } });
  expect(await second.message()).toMatchObject({ type: "rejected", reason: "invalid_profile" });
});

it("退室した人の全タブを閉じ、空いた席に座れる", async () => {
  const { room, owner } = await create();
  const first = await enter(room, owner);
  const duplicate = await enter(room, owner);
  const second = await enter(room);
  const third = await enter(room);
  third.send({ type: "leave" });
  expect(await third.message()).toMatchObject({ type: "rejected", request: "leave" });

  second.send({ type: "sit", profile });
  await Promise.all([first.snapshot(), duplicate.snapshot(), second.snapshot(), third.snapshot()]);
  first.send({ type: "leave" });
  await Promise.all([first.closed(1000), duplicate.closed(1000)]);
  expect(await second.snapshot()).toMatchObject({ you: 0, players: [{ profile }] });
  await third.snapshot();

  third.send({ type: "sit", profile });
  expect(await third.snapshot()).toMatchObject({ you: 1, players: [{ profile }, { profile }] });
});

it("最後の退室で観戦者と入室前の接続を閉じ、保存と Alarm を消す", async () => {
  const { room, owner, stub } = await create();
  const client = await enter(room, owner);
  const observer = await enter(room);
  const pending = await connect(room);
  await runInDurableObject(stub, async (_instance, { storage }) => {
    storage.sql.exec("CREATE TABLE example (id INTEGER PRIMARY KEY)");
    await storage.setAlarm(Date.now() + 60_000);
  });

  client.send({ type: "leave" });
  await Promise.all([client.closed(1000), observer.closed(4404), pending.closed(4404)]);
  await (await connect(room)).closed(4404);
  await runInDurableObject(stub, async (_instance, { storage }) => {
    expect([...storage.kv.list()]).toEqual([]);
    expect(
      storage.sql.exec("SELECT name FROM sqlite_master WHERE type = 'table'").toArray(),
    ).toEqual([]);
    expect(await storage.getAlarm()).toBeNull();
  });
});

it.each(["休止", "強制再起動"])("%sのあと同じ鍵で席に戻る", async (kind) => {
  const { room, owner, stub } = await create();
  const original = await enter(room, owner);
  if (kind === "休止") {
    await evictDurableObject(stub);
  } else {
    await abortAllDurableObjects();
    await original.closed(1006);
  }
  expect((await enter(room, owner)).initial.you).toBe(0);
  expect((await enter(room)).initial.you).toBe("spectator");
});

it("最後のタブの切断と復帰だけを配信し、観戦の出入りは配信しない", async () => {
  const { room, owner } = await create();
  const first = await enter(room, owner);
  const duplicate = await enter(room, owner);
  const observer = await enter(room);
  const visitor = await enter(room);
  first.socket.close(1000);
  visitor.socket.close(1000);
  await Promise.all([first.closed(1000), visitor.closed(1000)]);
  observer.send({ type: "leave" });
  expect(await observer.message()).toMatchObject({ type: "rejected", request: "leave" });

  duplicate.socket.close(1000);
  expect((await observer.snapshot()).players[0].connected).toBe(false);
  await enter(room, owner);
  expect((await observer.snapshot()).players[0].connected).toBe(true);
});

it.each([
  "{",
  new ArrayBuffer(1),
  JSON.stringify({ type: "enter", key: key(), extra: "a".repeat(4096) }),
  '{"type":"sit","profile":{}}',
])("不正な通信の接続だけを閉じる", async (data) => {
  const { room, owner } = await create();
  const first = await enter(room, owner);
  const client = await connect(room);
  client.socket.send(data);
  await client.closed(4400);
  const renamed = { ...profile, name: "改名" };
  first.send({ type: "sit", profile: renamed });
  expect((await first.snapshot()).players[0].profile).toEqual(renamed);
});

it("二度目の enter を断る", async () => {
  const { room, owner } = await create();
  const client = await enter(room, owner);
  const observer = await enter(room);
  client.send({ type: "enter", key: owner });
  await client.closed(4400);
  expect((await observer.snapshot()).players[0].connected).toBe(false);
});

it("既存のルームへの create を断り、保存を上書きしない", async () => {
  const { room, owner, stub } = await create();
  const original = await runInDurableObject(stub, (_instance, { storage }) =>
    storage.kv.get("room"),
  );

  await runInDurableObject(stub, (instance: Room) => {
    expect(() => instance.create({ game: "reversi", settings, seatCount: 2, players: [] })).toThrow(
      "Room already exists",
    );
  });

  const stored = await runInDurableObject(stub, (_instance, { storage }) => storage.kv.get("room"));
  expect(stored).toEqual(original);
  expect((await enter(room, owner)).initial.you).toBe(0);
});

it("休止したルームも ping に応答する", async () => {
  const { room, owner, stub } = await create();
  const client = await enter(room, owner);
  await evictDurableObject(stub);
  client.socket.send("ping");
  expect(await client.next()).toMatchObject({ type: "message", data: "pong" });
});

it("鍵は保存せず、両方の受け手の通信に鍵もハッシュも出さない", async () => {
  const { room, owner, stub } = await create();
  const client = await enter(room, owner);
  const other = key();
  const observer = await enter(room, other);
  observer.send({ type: "sit", profile });
  const messages = [
    client.initial,
    observer.initial,
    await client.snapshot(),
    await observer.snapshot(),
  ];
  const text = JSON.stringify(messages);
  const stored = await runInDurableObject(stub, (_instance, { storage }) =>
    JSON.stringify([...storage.kv.list()]),
  );

  for (const secret of [owner, other]) {
    const hash = createHash("sha256").update(secret).digest("hex");
    expect(text).not.toContain(secret);
    expect(text).not.toContain(hash);
    expect(stored).not.toContain(secret);
    expect(stored).toContain(hash);
  }
});
