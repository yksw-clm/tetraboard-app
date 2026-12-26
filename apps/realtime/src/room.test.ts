import { createHash, randomBytes } from "node:crypto";
import { abortAllDurableObjects, evictDurableObject, runInDurableObject } from "cloudflare:test";
import { env, exports } from "cloudflare:workers";
import { describe, expect, it } from "vitest";
import {
  connect,
  create,
  enter,
  host,
  saveProfile,
  post,
  profile,
  settings,
} from "./room-test-client.ts";
import type { Room } from "./room.ts";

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
  ])("不正な入力を断る %j", async (input) => {
    expect((await post(input)).status).toBe(400);
  });

  it("壊れた JSON を断る", async () => {
    const response = await exports.default.fetch(host + "/api/rooms", {
      headers: { Origin: host, Cookie: await saveProfile() },
      method: "POST",
      body: "{",
    });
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

it("参加順に座り、満席なら観戦になる", async () => {
  const { room } = await create();
  const other = { ...profile, icon: "unknown-icon" };
  const second = await enter(room, await saveProfile(other));
  const third = await enter(room);
  second.sit();
  expect(await second.snapshot()).toMatchObject({
    you: 1,
    players: [{ profile }, { profile: other }],
  });
  expect((await third.snapshot()).you).toBe("spectator");

  third.sit();
  expect(await third.message()).toEqual({ type: "rejected", request: "sit", reason: "full" });
});

it("退室した人の全タブを閉じ、空いた席に座れる", async () => {
  const { room } = await create();
  const guest = await saveProfile();
  const first = await enter(room, guest);
  const duplicate = await enter(room, guest);
  const third = await enter(room);
  third.send({ type: "leave", started: false });
  expect(await third.message()).toMatchObject({ type: "rejected", request: "leave" });

  first.sit();
  await Promise.all([first.snapshot(), duplicate.snapshot(), third.snapshot()]);
  first.send({ type: "leave", started: false });
  await Promise.all([first.closed(1000), duplicate.closed(1000)]);
  expect(await third.snapshot()).toMatchObject({
    you: "spectator",
    removals: third.initial.removals,
    players: [{ profile }],
  });

  third.sit();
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

  client.send({ type: "leave", started: false });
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

it.each(["休止", "強制再起動"])("%sのあと同じ Cookie で席に戻る", async (kind) => {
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
  observer.send({ type: "leave", started: false });
  expect(await observer.message()).toMatchObject({ type: "rejected", request: "leave" });

  duplicate.socket.close(1000);
  expect((await observer.snapshot()).players[0].connected).toBe(false);
  await enter(room, owner);
  expect((await observer.snapshot()).players[0].connected).toBe(true);
});

it.each([
  "{",
  new ArrayBuffer(1),
  JSON.stringify({ type: "enter", extra: "a".repeat(4096) }),
  '{"type":"sit","removals":0}',
])("不正な通信の接続だけを閉じる", async (data) => {
  const { room, owner } = await create();
  const first = await enter(room, owner);
  const client = await connect(room);
  client.socket.send(data);
  await client.closed(4400);
  first.ready();
  expect((await first.snapshot()).players[0].ready).toBe(true);
});

it("二度目の enter を断る", async () => {
  const { room, owner } = await create();
  const client = await enter(room, owner);
  const observer = await enter(room);
  client.send({ type: "enter" });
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

it("両方の受け手の通信に Cookie、ハッシュ、アカウント番号を出さない", async () => {
  const { room, owner, stub } = await create();
  const client = await enter(room, owner);
  const other = await saveProfile();
  const observer = await enter(room, other);
  observer.sit();
  const [seated, guestView] = await Promise.all([client.snapshot(), observer.snapshot()]);
  client.send({ type: "remove", memberId: seated.players[1].memberId });
  const removedViews = await Promise.all([client.snapshot(), observer.snapshot()]);
  const messages = [client.initial, observer.initial, seated, guestView, ...removedViews];
  const text = JSON.stringify(messages);
  const stored = await runInDurableObject(stub, (_instance, { storage }) =>
    JSON.stringify([...storage.kv.list()]),
  );

  for (const cookie of [owner, other]) {
    const secret = cookie.slice("__Host-session=".length);
    const hash = createHash("sha256").update(secret).digest("hex");
    expect(text).not.toContain(secret);
    expect(text).not.toContain(hash);
    expect(stored).not.toContain(secret);
    expect(stored).not.toContain(hash);
    const account = await env.DB.prepare("SELECT account_id FROM sessions WHERE token_hash = ?")
      .bind(hash)
      .first<string>("account_id");
    expect(account).toMatch(/^[a-f0-9-]{36}$/);
    expect(text).not.toContain(account!);
  }
});

it("アカウントがなければルームを作れない", async () => {
  expect((await post({}, null)).status).toBe(401);
});

it("観戦中にアカウントを作り、つなぎ直すと座れる", async () => {
  const { room, owner } = await create();
  const hostClient = await enter(room, owner);
  const observer = await enter(room, null);
  expect(observer.initial.you).toBe("spectator");
  const cookie = await saveProfile();
  observer.sit();
  expect(await observer.message()).toEqual({
    type: "rejected",
    request: "sit",
    reason: "no_account",
  });
  observer.socket.close(1000);
  await observer.closed(1000);

  const guest = await enter(room, cookie);
  expect(guest.initial.you).toBe("spectator");
  guest.sit();
  const [seated, seen] = await Promise.all([guest.snapshot(), hostClient.snapshot()]);
  expect(seated.you).toBe(1);
  expect(seen.players[1].profile).toEqual(profile);
});

it("自分で本人確認用ヘッダーを付けても観戦者になる", async () => {
  const { room, owner } = await create();
  const hash = createHash("sha256").update(owner.slice("__Host-session=".length)).digest("hex");
  const id = await env.DB.prepare("SELECT account_id FROM sessions WHERE token_hash = ?")
    .bind(hash)
    .first<string>("account_id");
  const client = await connect(room, null, {
    "tetraboard-auth": encodeURIComponent(JSON.stringify({ id, profile })),
  });
  client.send({ type: "enter" });
  expect((await client.snapshot()).you).toBe("spectator");
});

it("準備完了の席はプロフィールの保存、再接続、再着席で変わらない", async () => {
  const { room, owner } = await create();
  const first = await enter(room, owner);
  const cookie = await saveProfile();
  const guest = await enter(room, cookie);
  guest.sit();
  await Promise.all([first.snapshot(), guest.snapshot()]);
  guest.ready();
  const [before] = await Promise.all([guest.snapshot(), first.snapshot()]);
  expect(before.players[1]).toMatchObject({ profile, ready: true });

  const updated = await saveProfile({ name: "次郎", icon: "dog" }, cookie);
  const duplicate = await enter(room, updated);
  expect(duplicate.initial.players).toEqual(before.players);
  duplicate.sit();
  duplicate.send({ type: "remove", memberId: before.players[0].memberId });
  expect(await duplicate.message()).toEqual({
    type: "rejected",
    request: "remove",
    reason: "not_host",
  });
  duplicate.send({ type: "unready" });
  const [after] = await Promise.all([first.snapshot(), guest.snapshot(), duplicate.snapshot()]);
  expect(after.players).toEqual([before.players[0], { ...before.players[1], ready: false }]);
});

it("満席でも同じアカウントの着席を無視する", async () => {
  const { room, owner } = await create();
  const first = await enter(room, owner);
  const cookie = await saveProfile();
  const guest = await enter(room, cookie);
  const duplicate = await enter(room, cookie);
  guest.sit();
  await Promise.all([first.snapshot(), guest.snapshot(), duplicate.snapshot()]);
  duplicate.sit();
  duplicate.send({ type: "remove", memberId: first.initial.players[0].memberId });
  expect(await duplicate.message()).toEqual({
    type: "rejected",
    request: "remove",
    reason: "not_host",
  });
});

it("外された人はつなぎ直しても観戦者のままで、着席すると最新の名前になる", async () => {
  const { room, owner } = await create();
  const first = await enter(room, owner);
  const cookie = await saveProfile();
  const guest = await enter(room, cookie);
  guest.sit();
  const [full] = await Promise.all([first.snapshot(), guest.snapshot()]);
  first.send({ type: "remove", memberId: full.players[1].memberId });
  await Promise.all([first.snapshot(), guest.snapshot()]);
  const changed = { name: "次郎", icon: "dog" };
  const duplicate = await enter(room, await saveProfile(changed, cookie));
  expect(duplicate.initial).toMatchObject({ you: "spectator", players: [{ profile }] });

  duplicate.sit();
  const [seen, seated] = await Promise.all([
    first.snapshot(),
    duplicate.snapshot(),
    guest.snapshot(),
  ]);
  expect(seated.you).toBe(1);
  expect(seen.players[1].profile).toEqual(changed);
  expect(seen.players[1].memberId).not.toBe(full.players[1].memberId);
});
