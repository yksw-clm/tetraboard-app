import {
  abortAllDurableObjects,
  evictDurableObject,
  runDurableObjectAlarm,
  runInDurableObject,
} from "cloudflare:test";
import { env, exports } from "cloudflare:workers";
import type { Game } from "@tetraboard/game-core";
import { afterEach, beforeEach, expect, it, vi, type MockInstance } from "vitest";
import { createHash } from "node:crypto";
import type { Account } from "./account.ts";
import type { Snapshot } from "@tetraboard/protocol";
import type { RoomInfo } from "./room-info.ts";
import type { Room } from "./room.ts";
import { connect, create, enter, saveProfile, settings, startMatch } from "./room-test-client.ts";

vi.mock("./games.ts", async (original) => {
  const { games } = await original<typeof import("./games.ts")>();
  const { withClock } = await import("@tetraboard/clock");
  const { secretGame } = await import("./match-test-games.ts");
  const serial: typeof secretGame = {
    ...secretGame,
    start: (_, { now }) => [{ type: "start", deadline: now }],
    deadline: () => null,
    turns: (state) => secretGame.turns(state).slice(0, 1),
  };
  return { games: { ...games, secret: secretGame, three: withClock(serial) as Game } };
});

type Client = Awaited<ReturnType<typeof enter>>;
type Stub = Awaited<ReturnType<typeof create>>["stub"];

let start: number;
let now: MockInstance<typeof Date.now>;
const move = { type: "act", turn: 1, action: { square: 19 } } as const;

beforeEach(() => {
  start = Date.now();
  now = vi.spyOn(Date, "now").mockReturnValue(start);
  const fill = crypto.getRandomValues.bind(crypto);
  vi.spyOn(crypto, "getRandomValues").mockImplementation((array) => {
    if (array instanceof Uint32Array) {
      array.fill(0xffff_ffff);
      return array;
    }
    return fill(array);
  });
});
afterEach(() => vi.restoreAllMocks());

function at(ms: number) {
  now.mockReturnValue(start + ms);
}

async function started(
  mainMs = 600_000,
  seatCount = 2,
  game = seatCount === 2 ? "reversi" : "three",
) {
  const room = await create({
    game,
    seatCount,
    settings: { ...settings, clock: { ...settings.clock, mainMs } },
  });
  const guest = await saveProfile();
  const a = await enter(room.room, room.owner);
  const b = await enter(room.room, guest);
  b.send({ type: "sit" });
  await Promise.all([a.snapshot(), b.snapshot()]);
  if (seatCount === 2) await startMatch([a, b], (time) => now.mockReturnValue(time));
  return { ...room, guest, a, b };
}

async function three(mainMs: number) {
  const room = await started(mainMs, 3);
  const third = await saveProfile();
  const c = await enter(room.room, third);
  c.send({ type: "sit" });
  await Promise.all([room.a.snapshot(), room.b.snapshot(), c.snapshot()]);
  const [initial] = await startMatch([room.a, room.b, c], (time) => now.mockReturnValue(time));
  return { ...room, third, c, initial };
}

async function signal(stub: Stub, until = () => Date.now()) {
  await runInDurableObject(stub, (_, ctx) => {
    vi.spyOn(ctx, "getWebSocketAutoResponseTimestamp").mockImplementation(() => new Date(until()));
  });
}

async function close(client: Client, witness: Client) {
  client.socket.close(1000);
  await client.closed(1000);
  return witness.snapshot();
}

async function stored(stub: Stub) {
  return runInDurableObject(stub, async (_, { storage }) => ({
    room: storage.kv.get<RoomInfo>("room"),
    events: storage.sql
      .exec<{ at: number; event: string }>("SELECT at, event FROM events ORDER BY seq")
      .toArray(),
    alarm: await storage.getAlarm(),
  }));
}

async function alarm(stub: Stub) {
  expect(await runDurableObjectAlarm(stub)).toBe(true);
}

async function noSnapshot(client: Client) {
  client.send({ type: "sit" });
  expect(await client.message()).toEqual({ type: "rejected", request: "sit", reason: "started" });
}

function reason(snapshot: Snapshot, seat: number, withdrawalReason: string) {
  expect(snapshot.match?.view).toMatchObject({
    game: { withdrawn: { seat, reason: withdrawalReason } },
  });
}

it("切断から60秒ちょうどで脱落し、復帰で期限を数え直す（途中で休止）", async () => {
  const { a, b, room, owner, stub } = await started();
  expect((await close(a, b)).players[0].leavesAt).toBe(start + 60_000);
  at(59_999);
  await alarm(stub);
  await noSnapshot(b);
  const returned = await enter(room, owner);
  expect((await b.snapshot()).players[0].leavesAt).toBeNull();
  expect((await close(returned, b)).players[0].leavesAt).toBe(start + 119_999);
  await evictDurableObject(stub);
  await signal(stub);
  at(119_998);
  await alarm(stub);
  await noSnapshot(b);
  at(119_999);
  await alarm(stub);
  const ended = await b.snapshot();
  expect(ended.players[0]).toMatchObject({ left: true, connected: false, leavesAt: null });
  reason(ended, 0, "disconnected");
});

it("観戦者にも切断と復帰を配信し、変化のない Alarm では配信しない", async () => {
  const { a, b, room, owner, stub } = await started();
  const observer = await enter(room);
  await close(a, b);
  expect((await observer.snapshot()).players[0].leavesAt).toBe(start + 60_000);
  await enter(room, owner);
  await b.snapshot();
  expect((await observer.snapshot()).players[0].leavesAt).toBeNull();
  at(20_000);
  await alarm(stub);
  await noSnapshot(observer);
});

it("期限後に待っていた最後の席が閉じると、先に切れた席が負ける", async () => {
  const { a, b, room } = await started();
  await close(a, b);
  const observer = await enter(room);
  at(60_001);
  b.socket.close(1000);
  await b.closed(1000);
  const ended = await observer.snapshot();
  reason(ended, 0, "disconnected");
  expect(ended.players[1].leavesAt).toBe(start + 360_001);
});

it("期限後でも Alarm より先に本人が戻ると続く", async () => {
  const { a, b, room, owner, stub } = await started();
  await close(a, b);
  at(60_001);
  const returned = await enter(room, owner);
  expect(returned.initial.players[0]).toMatchObject({
    connected: true,
    left: false,
    leavesAt: null,
  });
  await b.snapshot();
  expect((await stored(stub)).events).toHaveLength(1);
});

it("期限後に待っていた席の操作が届くと、先に脱落を処理する", async () => {
  const { a, b } = await started();
  await close(b, a);
  at(60_000);
  a.send(move);
  expect(await a.message()).toMatchObject({ type: "rejected", reason: "not_your_turn" });
  reason(await a.snapshot(), 1, "disconnected");
});

async function everyoneAway() {
  const { a, b, room, guest, stub } = await started();
  await close(a, b);
  at(10_000);
  const observer = await enter(room);
  await close(b, observer);
  await signal(stub);
  at(60_000);
  await alarm(stub);
  await noSnapshot(observer);
  at(309_999);
  await alarm(stub);
  await noSnapshot(observer);
  return { room, guest, stub, observer };
}

it("全員が切れてから戻る席があれば、ほかの席はそこから60秒待つ", async () => {
  const { room, guest, stub, observer } = await everyoneAway();
  const returned = await enter(room, guest);
  expect(returned.initial.players[0].leavesAt).toBe(start + 369_999);
  await observer.snapshot();
  at(369_999);
  await alarm(stub);
  reason(await returned.snapshot(), 0, "disconnected");
});

it("全員が切れた対局は最後の切断から5分で先に切れた席が負け、記録を残す", async () => {
  const { room, stub, observer } = await everyoneAway();
  at(310_000);
  await alarm(stub);
  await observer.closed(4404);
  const result = await stored(stub);
  expect(result.alarm).toBeNull();
  expect(result.room?.players.map(({ left }) => left)).toEqual([true, true]);
  expect(JSON.parse(result.events[1].event)).toMatchObject({
    event: { seat: 0, reason: "disconnected" },
  });
  await (await connect(room)).closed(4404);
});

it("3席が全員切れて戻らなければ、最後の切断から5分後に切断順で脱落する", async () => {
  const { a, b, c, room, stub } = await three(600_000);
  const observer = await enter(room);
  await close(b, observer);
  await Promise.all([a.snapshot(), c.snapshot()]);
  at(10_000);
  await close(a, observer);
  await c.snapshot();
  at(20_000);
  await close(c, observer);
  await signal(stub);
  at(319_999);
  await alarm(stub);
  await noSnapshot(observer);
  expect((await stored(stub)).events).toHaveLength(1);
  at(320_000);
  await alarm(stub);
  await observer.closed(4404);
  const result = await stored(stub);
  expect(result.alarm).toBeNull();
  expect(result.room?.players.map(({ left }) => left)).toEqual([true, true, true]);
  expect(result.events.slice(1).map(({ event }) => JSON.parse(event).event)).toEqual([
    { type: "withdraw", seat: 1, reason: "disconnected" },
    { type: "withdraw", seat: 0, reason: "disconnected" },
  ]);
});

async function stoppedWhileAway() {
  const { a, b, room, guest } = await started(1_000_000);
  await close(a, b);
  await abortAllDurableObjects();
  await b.closed(1006);
  at(330_000);
  return { room, guest, resumed: exports.Room.getByName(room) };
}

it("切断中に5分以上停止し、先に Alarm が動いても即脱落しない", async () => {
  const { room, guest, resumed } = await stoppedWhileAway();

  await alarm(resumed);
  expect((await stored(resumed)).alarm).toBe(start + 630_000);
  const observer = await enter(room);
  expect(observer.initial.players.map(({ leavesAt }) => leavesAt)).toEqual([
    start + 630_000,
    start + 630_000,
  ]);

  const returned = await enter(room, guest);
  expect(returned.initial.players[0]).toMatchObject({ left: false, leavesAt: start + 390_000 });
  expect((await stored(resumed)).events).toHaveLength(1);
  at(390_000);
  await alarm(resumed);
  reason(await returned.snapshot(), 0, "disconnected");
});

it("切断中に5分以上停止し、先に相手が戻っても即脱落しない", async () => {
  const { room, guest, resumed } = await stoppedWhileAway();
  expect((await stored(resumed)).alarm).toBe(start + 60_000);

  const returned = await enter(room, guest);
  expect(returned.initial.players[0]).toMatchObject({ left: false, leavesAt: start + 390_000 });
  expect((await stored(resumed)).events).toHaveLength(1);
  at(390_000);
  await alarm(resumed);
  reason(await returned.snapshot(), 0, "disconnected");
});

it("接続中に再起動したら先に戻った席を待つ側とする", async () => {
  const { a, b, room, guest } = await started();
  await abortAllDurableObjects();
  await Promise.all([a.closed(1006), b.closed(1006)]);
  at(120_000);
  const returned = await enter(room, guest);
  expect(returned.initial.players).toMatchObject([
    { connected: false, leavesAt: start + 180_000 },
    { connected: true, leavesAt: null },
  ]);
  expect((await stored(exports.Room.getByName(room))).events).toHaveLength(1);
});

it("90秒で合図のない席と観戦者を閉じ、合図のある席を残す", async () => {
  const { a, b, room, owner, stub } = await started();
  const observer = await enter(room, null);
  const hash = createHash("sha256").update(owner.slice("__Host-session=".length)).digest("hex");
  const ownerId = await env.DB.prepare("SELECT account_id FROM sessions WHERE token_hash = ?")
    .bind(hash)
    .first<string>("account_id");
  await runInDurableObject(stub, (_, ctx) => {
    vi.spyOn(ctx, "getWebSocketAutoResponseTimestamp").mockImplementation((peer) =>
      (peer.deserializeAttachment() as { account: Account | null } | null)?.account?.id === ownerId
        ? new Date(start + 20_000)
        : null,
    );
  });
  at(89_999);
  await alarm(stub);
  at(90_000);
  await alarm(stub);
  await Promise.all([b.closed(4408), observer.closed(4408)]);
  expect((await a.snapshot()).players[1].leavesAt).toBe(start + 150_000);
  expect((await stored(stub)).alarm).toBe(start + 110_000);
});

it("観戦者だけがつながっても合図の期限で起きる", async () => {
  const { room, stub } = await create();
  const observer = await enter(room);
  expect((await stored(stub)).alarm).toBe(start + 90_000);
  at(90_000);
  await alarm(stub);
  await observer.closed(4408);
  expect((await stored(stub)).alarm).toBe(start + 300_000);
});

it("100秒ぶりの通信が操作なら送信した席は切れない", async () => {
  const { a, b } = await started();
  at(100_000);
  a.send(move);
  await b.closed(4408);
  expect(await a.snapshot()).toMatchObject({
    players: [{ connected: true }, { connected: false, leavesAt: start + 160_000 }],
    match: { view: { game: { withdrawn: null } } },
  });
});

it("新しい接続の入室後に古い接続の切断通知が届いても切断扱いにしない", async () => {
  const { a, b, room, owner } = await started();
  const returned = await enter(room, owner);

  a.socket.close(1000);
  await a.closed(1000);

  b.send({ type: "sit" });
  expect(await b.message()).toEqual({ type: "rejected", request: "sit", reason: "started" });
  await noSnapshot(returned);
});

it.each([
  [60_000, 1, "timeout"],
  [60_000, 0, "timeout"],
  [60_001, 0, "disconnected"],
] as const)(
  "期限が両方過ぎていれば早いほう、同時は対局が先 (%s, %s)",
  async (mainMs, beforeClose, expected) => {
    const { a, b, stub } = await started(mainMs);
    at(beforeClose);
    await close(a, b);
    at(70_000);
    await alarm(stub);
    const snapshot = await b.snapshot();
    expect(snapshot.match?.view).toMatchObject({
      game: { withdrawn: { seat: 0, reason: expected } },
    });
  },
);

it("3席で番を持たない席が脱落しても、残った番と対局の期限を保つ", async () => {
  const { a, b, c, stub, initial } = await three(120_000);
  await close(c, a);
  await b.snapshot();
  at(60_000);
  await alarm(stub);
  const snapshot = await a.snapshot();
  expect(snapshot.players[2].left).toBe(true);
  expect(snapshot.match?.turn).toBe(initial.match?.turn);
  expect(snapshot.match?.view).toMatchObject({
    clock: { running: { seat: 0, deadline: start + 120_000 } },
  });
  expect((await stored(stub)).events.map(({ event }) => JSON.parse(event))).toContainEqual({
    type: "game",
    event: { type: "withdraw", seat: 2, reason: "disconnected" },
    clock: null,
  });
  await b.snapshot();
  at(100_000);
  await signal(stub);
  await alarm(stub);
  expect((await stored(stub)).alarm).toBe(start + 120_000);
});

it("3席で番の席が先に脱落したら、次の時計は脱落を処理した時刻から始まる", async () => {
  const { a, b, c, stub } = await three(70_000);
  await close(a, b);
  await c.snapshot();
  at(75_000);
  await alarm(stub);
  const snapshot = await b.snapshot();
  expect(snapshot.match?.turn).toBe(1);
  expect(snapshot.players[0].left).toBe(true);
  expect(snapshot.match?.view).toMatchObject({
    clock: { running: { seat: 1, deadline: start + 145_000 } },
  });
  expect((await stored(stub)).events.at(-1)?.at).toBe(start + 75_000);
});

it("遅い Alarm で番の席だけが脱落し、次の番には持ち時間が全部残る", async () => {
  const { a, b, c, stub } = await three(70_000);
  await close(a, b);
  await c.snapshot();
  await signal(stub);

  at(150_000);
  await alarm(stub);

  const snapshot = await b.snapshot();
  expect(snapshot.players.map(({ left }) => left)).toEqual([true, false, false]);
  expect(snapshot.match?.turn).toBe(1);
  expect(snapshot.match?.view).toMatchObject({
    clock: { running: { seat: 1, deadline: start + 220_000 } },
    game: { outcome: null },
  });
});

it("遅い Alarm で番でない席の脱落を、番の席の時間切れより先に記録する", async () => {
  const { a, b, c, stub } = await three(70_000);
  await close(c, a);
  await b.snapshot();
  await signal(stub);

  at(150_000);
  await alarm(stub);

  const snapshot = await b.snapshot();
  expect(snapshot.players.map(({ left }) => left)).toEqual([false, false, true]);
  expect(snapshot.match?.turn).toBeNull();
  expect(snapshot.match?.view).toMatchObject({ clock: { running: null } });
  const { events } = await stored(stub);
  expect(events.slice(1).map(({ event }) => JSON.parse(event).event)).toEqual([
    { type: "withdraw", seat: 2, reason: "disconnected" },
    { type: "withdraw", seat: 0, reason: "timeout" },
  ]);
});

it("開始前に別の席が着席しても、作った人の退室期限は延びない", async () => {
  const { room } = await create();
  at(200_000);
  const guest = await enter(room);

  guest.send({ type: "sit" });

  const snapshot = await guest.snapshot();
  expect(snapshot.players[0]).toMatchObject({ connected: false, leavesAt: start + 300_000 });
});

it("開始前も、期限後に Alarm より先に本人が戻ると席とホストを保つ", async () => {
  const { room, owner } = await create();
  const a = await enter(room, owner);
  const b = await enter(room);
  b.send({ type: "sit" });
  await Promise.all([a.snapshot(), b.snapshot()]);
  await close(a, b);
  at(300_001);

  const returned = await enter(room, owner);

  expect(returned.initial).toMatchObject({
    you: 0,
    match: null,
    players: [{ host: true, connected: true, leavesAt: null }, { host: false }],
  });
});

it("本物の ping への自動応答で接続が維持される", async () => {
  const { room, owner, stub } = await create();
  at(-60_000);
  const client = await enter(room, owner);
  client.socket.send("ping");
  const pong = await client.next();
  expect(pong).toMatchObject({ type: "message", data: "pong" });

  at(60_000);
  await alarm(stub);

  const observer = await enter(room);
  expect(observer.initial.players[0]).toMatchObject({ connected: true, leavesAt: null });
});

it("開始前は5分で席を空け、最後の席なら未入室の接続も閉じて保存を消す", async () => {
  const { room, owner, stub } = await create();
  const a = await enter(room, owner);
  const watcher = await enter(room);
  await close(a, watcher);
  const b = await enter(room);
  b.send({ type: "sit" });
  await Promise.all([b.snapshot(), watcher.snapshot()]);
  await signal(stub);
  at(300_000);
  await alarm(stub);
  expect((await watcher.snapshot()).players).toHaveLength(1);
  await b.snapshot();
  at(310_000);
  await close(b, watcher);
  at(610_000);
  const pending = await connect(room);
  await alarm(stub);
  await Promise.all([watcher.closed(4404), pending.closed(4404)]);
  await runInDurableObject(stub, async (_, { storage }) => {
    expect(storage.kv.get("room")).toBeUndefined();
    expect(
      storage.sql.exec("SELECT name FROM sqlite_master WHERE name = 'events'").toArray(),
    ).toEqual([]);
    expect(await storage.getAlarm()).toBeNull();
  });
});

it("作っただけのルームも5分で消える", async () => {
  const { room, stub } = await create();
  at(299_999);
  await alarm(stub);
  expect((await stored(stub)).room).toBeDefined();
  at(300_000);
  await alarm(stub);
  await (await connect(room)).closed(4404);
  await runInDurableObject(stub, async (_, { storage }) => {
    expect(storage.kv.get("room")).toBeUndefined();
    expect(await storage.getAlarm()).toBeNull();
  });
});

it("終局後に相手が切断して復帰しても、先に切れた席は元の期限で退室する", async () => {
  const { a, b, room, guest, stub } = await started();
  a.send({ type: "resign" });
  await Promise.all([a.snapshot(), b.snapshot()]);
  const observer = await enter(room);
  const initial = await close(a, observer);
  await b.snapshot();
  await signal(stub);

  at(240_000);
  const afterClose = await close(b, observer);
  at(270_000);
  const returned = await enter(room, guest);
  await observer.snapshot();

  expect([initial, afterClose, returned.initial].map(({ players }) => players[0].leavesAt)).toEqual(
    [start + 300_000, start + 300_000, start + 300_000],
  );
  at(300_000);
  await alarm(stub);
  expect((await returned.snapshot()).players[0]).toMatchObject({ left: true, leavesAt: null });
});

it("終局後に本人が戻って再び切れたら、その時点から5分を数える", async () => {
  const { a, b, room, owner, stub } = await started();
  a.send({ type: "resign" });
  await Promise.all([a.snapshot(), b.snapshot()]);
  expect((await close(a, b)).players[0].leavesAt).toBe(start + 300_000);
  await signal(stub);

  at(200_000);
  const returned = await enter(room, owner);
  expect((await b.snapshot()).players[0].leavesAt).toBeNull();
  at(210_000);

  expect((await close(returned, b)).players[0].leavesAt).toBe(start + 510_000);
});

it("終局後は切断した席ごとに5分で退室し、戻った退室者はルームを延ばさない", async () => {
  const { a, b, room, owner, stub } = await started();
  a.send({ type: "resign" });
  await Promise.all([a.snapshot(), b.snapshot()]);
  expect((await close(a, b)).players[0].leavesAt).toBe(start + 300_000);
  await signal(stub);
  at(300_000);
  await alarm(stub);
  expect((await b.snapshot()).players[0].left).toBe(true);
  const returned = await enter(room, owner);
  expect(returned.initial.you).toBe(0);
  reason(returned.initial, 0, "resigned");
  expect(returned.initial.players[0]).toMatchObject({
    left: true,
    connected: false,
    leavesAt: null,
  });
  await close(b, returned);
  at(600_000);
  await alarm(stub);
  await returned.closed(4404);
  expect((await stored(stub)).alarm).toBeNull();
});

it("時計が戻っても非公開の操作時刻を leavesAt に使わない", async () => {
  const { a, b, room, stub } = await started(120_000, 2, "secret");
  const observer = await enter(room);
  at(10_000);
  a.send({ type: "act", turn: 1, action: "secret" });
  await a.snapshot();
  await noSnapshot(b);
  await noSnapshot(observer);
  at(5_000);
  expect((await close(b, observer)).players[1].leavesAt).toBe(start + 65_000);
  expect((await stored(stub)).events.at(-1)?.at).toBe(start + 10_000);
});

it("脱落を保存できなければ記録と席を巻き戻し、再度の Alarm で処理する", async () => {
  const { a, b, stub } = await started();
  await close(a, b);
  const before = await stored(stub);
  at(60_000);
  await runInDurableObject(stub, (room: Room, { storage }) => {
    storage.sql.exec(
      "CREATE TRIGGER fail_event AFTER INSERT ON events BEGIN SELECT RAISE(ABORT, 'test failure'); END",
    );
    expect(() => room.alarm()).toThrow("test failure");
    storage.sql.exec("DROP TRIGGER fail_event");
  });
  expect(await stored(stub)).toEqual(before);
  await noSnapshot(b);
  await alarm(stub);
  reason(await b.snapshot(), 0, "disconnected");
});

it("2人目の脱落の保存が失敗しても、1人目の脱落を配信する", async () => {
  const { a, b, c, stub } = await three(120_000);
  await close(a, c);
  await b.snapshot();
  await close(b, c);
  at(60_000);
  await runInDurableObject(stub, (room: Room, { storage }) => {
    storage.sql.exec(`CREATE TRIGGER fail_second_withdrawal AFTER INSERT ON events
      WHEN json_extract(NEW.event, '$.event.type') = 'withdraw'
        AND json_extract(NEW.event, '$.event.seat') = 1
      BEGIN SELECT RAISE(ABORT, 'test second withdrawal failure'); END`);
    expect(() => room.alarm()).toThrow("test second withdrawal failure");
    storage.sql.exec("DROP TRIGGER fail_second_withdrawal");
  });
  expect((await c.snapshot()).players.map(({ left }) => left)).toEqual([true, false, false]);
  await alarm(stub);
  expect((await c.snapshot()).players.map(({ left }) => left)).toEqual([true, true, false]);
});

it("再起動後に唯一戻った席が退室しても、残った席にはそこから5分の猶予がある", async () => {
  const { a, b, c, room, third } = await three(1_000_000);
  await close(a, c);
  await b.snapshot();
  await close(b, c);
  await abortAllDurableObjects();
  await c.closed(1006);

  at(330_000);
  const returned = await enter(room, third);
  expect(returned.initial.players.slice(0, 2).map(({ leavesAt }) => leavesAt)).toEqual([
    start + 390_000,
    start + 390_000,
  ]);
  const observer = await enter(room);
  at(340_000);
  returned.send({ type: "leave", started: true });
  await returned.closed(1000);
  const snapshot = await observer.snapshot();
  expect(snapshot.players.slice(0, 2).map(({ leavesAt }) => leavesAt)).toEqual([
    start + 640_000,
    start + 640_000,
  ]);
  const resumed = exports.Room.getByName(room);
  await signal(resumed);
  at(639_999);
  await alarm(resumed);
  await noSnapshot(observer);
  at(640_000);
  await alarm(resumed);
  await observer.closed(4404);
});

it("再起動後に唯一戻った席が投了しても、切断中の席の退室期限は過去に戻らない", async () => {
  const { a, b, room, guest } = await started(1_000_000);
  await close(a, b);
  await abortAllDurableObjects();
  await b.closed(1006);

  at(330_000);
  const returned = await enter(room, guest);
  expect(returned.initial.players[0].leavesAt).toBe(start + 390_000);
  at(340_000);
  returned.send({ type: "resign" });
  const ended = await returned.snapshot();
  reason(ended, 1, "resigned");
  expect(ended.players[0]).toMatchObject({ left: false, leavesAt: start + 630_000 });
  const resumed = exports.Room.getByName(room);
  await evictDurableObject(resumed);
  await signal(resumed);
  at(629_999);
  await alarm(resumed);
  await noSnapshot(returned);
  at(630_000);
  await alarm(resumed);
  expect((await returned.snapshot()).players[0]).toMatchObject({ left: true, leavesAt: null });
});

it("脱落で終局したとき、切断中の別の席は自身の切断から5分で退室する", async () => {
  const { a, b, c, stub } = await three(600_000);
  await close(a, b);
  await c.snapshot();
  at(50_000);
  const ongoing = await close(b, c);
  at(55_000);
  c.send({ type: "resign" });
  await noSnapshot(c);
  expect(ongoing.match?.view).toMatchObject({ game: { outcome: null } });
  expect(ongoing.players[1].leavesAt).toBe(start + 110_000);

  at(60_000);
  await alarm(stub);

  const ended = await c.snapshot();
  expect(ended.match?.view).toMatchObject({ clock: { running: null } });
  expect(ended.players[0].left).toBe(true);
  expect(ended.players[1]).toMatchObject({ left: false, leavesAt: start + 350_000 });
});

it("終局後に1席だけが復帰して退室しても、ほかの席の期限は動かない", async () => {
  const { a, b, c, room, guest } = await three(600_000);
  a.send({ type: "resign" });
  await Promise.all([a.snapshot(), b.snapshot(), c.snapshot()]);
  b.send({ type: "resign" });
  const [ended] = await Promise.all([a.snapshot(), b.snapshot(), c.snapshot()]);
  expect(ended.match?.view).toMatchObject({ clock: { running: null } });

  await close(a, b);
  await c.snapshot();
  at(50_000);
  await close(b, c);
  at(60_000);
  const observer = await enter(room);
  await close(c, observer);
  at(100_000);
  const returned = await enter(room, guest);
  await observer.snapshot();
  expect(returned.initial.players.map(({ leavesAt }) => leavesAt)).toEqual([
    start + 300_000,
    null,
    start + 360_000,
  ]);

  at(110_000);
  returned.send({ type: "leave", started: true });
  await returned.closed(1000);

  const snapshot = await observer.snapshot();
  expect(snapshot.players.map(({ leavesAt }) => leavesAt)).toEqual([
    start + 300_000,
    null,
    start + 360_000,
  ]);
  expect(snapshot.players[1].left).toBe(true);
});
