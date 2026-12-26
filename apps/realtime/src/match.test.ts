import {
  abortAllDurableObjects,
  evictDurableObject,
  runDurableObjectAlarm,
  runInDurableObject,
} from "cloudflare:test";
import type { ClockedView } from "@tetraboard/clock";
import { legalMoves, reversi, type ReversiTypes } from "@tetraboard/reversi/rules";
import { afterEach, expect, it, vi } from "vitest";
import type { ClientMessage, Snapshot } from "@tetraboard/protocol";
import type { RoomInfo } from "./room-info.ts";
import type { Room } from "./room.ts";
import { connect, create, enter, key, profile, settings } from "./room-test-client.ts";

vi.mock("./games.ts", async (original) => {
  const { games } = await original<typeof import("./games.ts")>();
  const { secretGame } = await import("./match-test-games.ts");
  return { games: { ...games, secret: secretGame } };
});

const opponent = { ...profile, name: "次郎" };
const startTime = Date.now();
const deadline = startTime + settings.clock.mainMs;
const heartbeatAlarm = startTime + 90_000;
const move = { type: "act", turn: 1, action: { square: 19 } } as const;
type Client = Awaited<ReturnType<typeof enter>>;
type Stub = Awaited<ReturnType<typeof create>>["stub"];

afterEach(() => vi.restoreAllMocks());

function view(snapshot: Snapshot) {
  return snapshot.match?.view as ClockedView<ReversiTypes>;
}

function freeze() {
  return vi.spyOn(Date, "now").mockReturnValue(startTime);
}

function fixShuffle(value = 0xffff_ffff) {
  const fill = crypto.getRandomValues.bind(crypto);
  vi.spyOn(crypto, "getRandomValues").mockImplementation((array) => {
    if (array instanceof Uint32Array) {
      array.fill(value);
      return array;
    }
    return fill(array);
  });
}

async function started(input?: Parameters<typeof create>[0]) {
  const room = await create(input);
  const guest = key();
  const first = await enter(room.room, room.owner);
  const second = await enter(room.room, guest);
  fixShuffle();
  second.send({ type: "sit", profile: opponent });
  const views = await Promise.all([first.snapshot(), second.snapshot()]);
  return { ...room, first, second, guest, views };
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

async function rejected(client: Client, request: ClientMessage, reason: string) {
  client.send(request);
  expect(await client.message()).toEqual({ type: "rejected", request: request.type, reason });
}

it.each(["通常", "毎手休止", "途中で再起動"])("%sで同じ棋譜を終局まで打つ", async (mode) => {
  freeze();
  const { room, stub, owner, guest, first, second, views } = await started();
  let clients = [first, second];
  let snapshots: Snapshot[] = views;
  let expected = reversi.initialState({}, 2);
  for (const event of reversi.start(expected, { now: startTime, random: Math.random })) {
    expected = reversi.apply(expected, event);
  }

  for (let moves = 0; expected.turn !== null; moves++) {
    const { seat, number } = expected.turn;
    const action = { square: legalMoves(expected.board, seat)[0] };
    const beforeRestart = snapshots.map(({ match }) => match);
    if (mode === "毎手休止") await evictDurableObject(stub);
    if (mode === "途中で再起動" && [10, 25, 45].includes(moves)) {
      await abortAllDurableObjects();
      await Promise.all(clients.map((client) => client.closed(1006)));
      const a = await enter(room, owner);
      const b = await enter(room, guest);
      snapshots = [await a.snapshot(), b.initial];
      clients = [a, b];
    }
    expect(snapshots.map(({ match }) => match)).toEqual(beforeRestart);
    expect(snapshots[seat].match?.turn).toBe(number);
    clients[seat].send({ type: "act", turn: number, action });
    const step = reversi.decide(expected, seat, action, { now: startTime, random: Math.random });
    if (!step.ok) throw new Error(step.reason);
    for (const event of step.events) expected = reversi.apply(expected, event);
    snapshots = await Promise.all(clients.map((client) => client.snapshot()));
    for (const snapshot of snapshots) expect(view(snapshot).game).toEqual(expected);
  }
  expect(expected.outcome).not.toBeNull();
  expect((await stored(stub)).alarm).toBe(heartbeatAlarm);
});

it.each([true, false])("全員がつながると始まり、名前も抽選した席へ移る (%s)", async (swapped) => {
  const { room, owner } = await create();
  const second = await enter(room);
  second.send({ type: "sit", profile: opponent });
  expect(await second.snapshot()).toMatchObject({ you: 1, match: null });
  const witness = await enter(room);
  fixShuffle(swapped ? 0 : 0xffff_ffff);
  const first = await enter(room, owner);
  const snapshot = await witness.snapshot();
  expect(first.initial.you).toBe(swapped ? 1 : 0);
  expect(first.initial.match?.turn).toBe(swapped ? null : 1);
  expect(snapshot.players.map((player) => player.profile)).toEqual(
    swapped ? [opponent, profile] : [profile, opponent],
  );
});

it("早い Alarm を設定し直し、遅れて複数回動いても一度だけ時間切れになる", async () => {
  const now = freeze();
  const { first, second, stub } = await started();
  const before = await stored(stub);
  expect(before.alarm).toBe(deadline);
  expect(await runDurableObjectAlarm(stub)).toBe(true);
  expect(await stored(stub)).toEqual(before);
  await rejected(first, { type: "sit", profile }, "started");
  now.mockReturnValue(deadline + 100);
  expect(await runDurableObjectAlarm(stub)).toBe(true);
  for (const snapshot of await Promise.all([first.snapshot(), second.snapshot()])) {
    expect(view(snapshot).game.withdrawn).toEqual({ seat: 0, reason: "timeout" });
  }
  const after = await stored(stub);
  expect(after.events).toHaveLength(before.events.length + 2);
  expect(after.alarm).toBe(heartbeatAlarm);
  await runInDurableObject(stub, (room: Room) => room.alarm());
  expect(await stored(stub)).toEqual(after);
});

it("期限後の操作を断ってから全員に時間切れを配信する", async () => {
  const now = freeze();
  const { first, second, stub } = await started();
  now.mockReturnValue(deadline);
  await rejected(first, move, "not_your_turn");
  for (const snapshot of await Promise.all([first.snapshot(), second.snapshot()])) {
    expect(view(snapshot).game.withdrawn).toEqual({ seat: 0, reason: "timeout" });
  }
  expect((await stored(stub)).alarm).toBe(heartbeatAlarm);
});

it("二重送信は一手だけ記録し、時計が戻っても記録の時刻を保つ", async () => {
  const now = freeze();
  const { first, second, stub } = await started();
  now.mockReturnValue(startTime - 10_000);
  first.send(move);
  first.send(move);
  expect((await first.snapshot()).now).toBe(startTime);
  await second.snapshot();
  expect(await first.message()).toMatchObject({ type: "rejected", reason: "not_your_turn" });
  const { events } = await stored(stub);
  expect(events).toHaveLength(3);
  expect(events.map(({ at }) => at)).toEqual([startTime, startTime, startTime]);
});

it("対局の状態と席に応じて操作を断り、不正な着手の形を区別する", async () => {
  const lobby = await create();
  const waiting = await enter(lobby.room, lobby.owner);
  await rejected(waiting, move, "not_playing");
  await rejected(waiting, { type: "resign" }, "not_playing");

  const { room, first, second } = await started();
  const observer = await enter(room);
  await rejected(observer, move, "spectator");
  await rejected(observer, { type: "resign" }, "spectator");
  await rejected(second, move, "not_your_turn");
  await rejected(first, { ...move, action: {} }, "invalid_action");
  await rejected(observer, { type: "sit", profile: { name: "", icon: "" } }, "started");
  expect(observer.initial.match?.outcome).toBeNull();
  first.send({ type: "resign" });
  for (const snapshot of await Promise.all([
    first.snapshot(),
    second.snapshot(),
    observer.snapshot(),
  ])) {
    expect(snapshot.match?.outcome).toEqual([
      { seats: [1], rank: 1 },
      { seats: [0], rank: 2 },
    ]);
    expect(view(snapshot).game.withdrawn).toEqual({ seat: 0, reason: "resigned" });
    expect(snapshot.players[0]).toMatchObject({ left: false, connected: true });
  }
  await rejected(first, move, "not_your_turn");
  await rejected(first, { type: "resign" }, "not_playing");

  for (const input of [
    { type: "act", turn: 1 },
    { ...move, turn: "1" },
  ]) {
    const invalid = await enter(room);
    invalid.socket.send(JSON.stringify(input));
    await invalid.closed(4400);
  }
});

it("隠れた操作を本人にだけ配信し、復帰しても相手の値を隠す", async () => {
  const { room, first, second, guest } = await started({ game: "secret" });
  const observer = await enter(room);
  first.send({ type: "act", turn: 1, action: "private choice" });
  expect((await first.snapshot()).match).toMatchObject({
    view: { choice: "private choice" },
    turn: null,
  });
  await rejected(second, { type: "sit", profile }, "started");
  await rejected(observer, { type: "sit", profile }, "started");
  second.socket.close(1000);
  await second.closed(1000);
  const returned = await enter(room, guest);
  expect(returned.initial.match).toMatchObject({ view: { choice: null }, turn: 1 });
});

it("非公開の操作で休止復帰や再接続後の表示時刻が変わらない", async () => {
  const now = freeze();

  async function observe(withChoice: boolean) {
    now.mockReturnValue(startTime);
    const { room, first, second, guest, stub } = await started({ game: "secret" });
    const observer = await enter(room);
    now.mockReturnValue(startTime + 10_000);
    if (withChoice) {
      first.send({ type: "act", turn: 1, action: "private choice" });
      await first.snapshot();
    }
    await rejected(second, { type: "sit", profile }, "started");
    await rejected(observer, { type: "sit", profile }, "started");

    await evictDurableObject(stub);
    now.mockReturnValue(startTime + 5_000);
    second.socket.close(1000);
    await second.closed(1000);
    const disconnected = await observer.snapshot();
    const returned = await enter(room, guest);
    const reconnected = await observer.snapshot();
    const newObserver = await enter(room);
    await rejected(newObserver, { type: "sit", profile }, "started");

    returned.send({ type: "act", turn: 1, action: "another choice" });
    await returned.snapshot();
    const lastAt = (await stored(stub)).events.at(-1)?.at;
    vi.mocked(crypto.getRandomValues).mockRestore();
    return {
      snapshots: [disconnected, returned.initial, reconnected, newObserver.initial],
      lastAt,
    };
  }

  const withoutChoice = await observe(false);
  const withChoice = await observe(true);
  expect(withChoice.snapshots).toEqual(withoutChoice.snapshots);
  for (const snapshot of withChoice.snapshots) expect(snapshot.match?.outcome).toBeNull();
  expect(withChoice.snapshots.map(({ now: shown }) => shown)).toEqual(
    Array(4).fill(startTime + 5_000),
  );
  expect(withChoice.lastAt).toBe(startTime + 10_000);
  expect(withoutChoice.lastAt).toBe(startTime + 5_000);
});

it.each([
  { type: "increment", mainMs: 60_000, incrementMs: 0 },
  { type: "byoyomi", mainMs: 60_000, periodMs: 5_000 },
])("時計が戻っても、配信する時刻は表示中の番が始まった時刻を下回らない ($type)", async (clock) => {
  const now = freeze();
  const { room, first, second, stub } = await started({ settings: { game: {}, clock } });
  const turnStart = startTime + 10_000;
  now.mockReturnValue(turnStart);
  first.send(move);
  await Promise.all([first.snapshot(), second.snapshot()]);
  await evictDurableObject(stub);
  now.mockReturnValue(startTime + 5_000);
  expect((await enter(room)).initial.now).toBe(turnStart);
});

async function failInsert(stub: Stub, seq: number) {
  await runInDurableObject(stub, (_, { storage }) => {
    storage.sql.exec(`CREATE TRIGGER fail_event AFTER INSERT ON events WHEN NEW.seq = ${seq}
      BEGIN SELECT RAISE(ABORT, 'test write failure'); END`);
  });
}

async function allowInsert(stub: Stub) {
  await runInDurableObject(stub, (_, { storage }) =>
    storage.sql.exec("DROP TRIGGER fail_event").toArray(),
  );
}

it.each([move, { type: "resign" }, { type: "leave", started: true }] satisfies ClientMessage[])(
  "$type の保存が途中で失敗すると記録と期限と退室状態を巻き戻し、再試行できる",
  async (request) => {
    const { room, owner, first, second, stub } = await started();
    const before = await stored(stub);
    await failInsert(stub, before.events.length + 2);
    first.send(request);
    await first.closed(1011);
    expect((await second.snapshot()).players[0]).toMatchObject({ left: false, connected: false });
    const after = await stored(stub);
    expect(after.events).toEqual(before.events);
    expect(after.room).toMatchObject({
      started: true,
      players: [{ left: false }, { left: false }],
    });
    expect(after.alarm).toBe(before.alarm);
    await allowInsert(stub);
    const returned = await enter(room, owner);
    await second.snapshot();
    returned.send(request);
    const successful = await second.snapshot();
    expect((await stored(stub)).events).toHaveLength(before.events.length + 2);
    if (request.type === "leave") {
      await returned.closed(1000);
    } else {
      await returned.snapshot();
    }
    expect(successful.players[0].left).toBe(request.type === "leave");
    expect(view(successful).game.withdrawn?.reason ?? null).toBe(
      request.type === "act" ? null : request.type === "leave" ? "left" : "resigned",
    );
  },
);

it("着席と同時の開始を保存できないと、着席を取り消して座り直せる", async () => {
  const { room, owner, stub } = await create();
  const first = await enter(room, owner);
  const guest = key();
  const second = await enter(room, guest);
  const before = await stored(stub);
  await failInsert(stub, 1);
  second.send({ type: "sit", profile: opponent });
  await second.closed(1011);
  await rejected(first, move, "not_playing");
  expect(await stored(stub)).toEqual(before);

  await allowInsert(stub);
  const returned = await enter(room, guest);
  expect(returned.initial).toMatchObject({ you: "spectator", match: null, players: [{ profile }] });
  returned.send({ type: "sit", profile: opponent });
  for (const snapshot of await Promise.all([first.snapshot(), returned.snapshot()])) {
    expect(snapshot.match).not.toBeNull();
  }
});

it("入室時の開始を保存できなくても席は残り、つなぎ直すと始まる", async () => {
  const now = freeze();
  const { room, owner, stub } = await create();
  const second = await enter(room);
  second.send({ type: "sit", profile: opponent });
  expect(await second.snapshot()).toMatchObject({ you: 1, match: null });
  const before = await stored(stub);
  await failInsert(stub, 1);
  const first = await connect(room);
  now.mockReturnValue(startTime + 1);
  first.send({ type: "enter", key: owner });
  await first.closed(1011);
  const after = await stored(stub);
  expect(after.events).toEqual(before.events);
  expect(after.room).toMatchObject({ started: false, players: [{ left: false }, { left: false }] });
  expect(after.alarm).toBe(before.alarm);
  expect((await second.snapshot()).players[0].leavesAt).toBe(startTime + 300_001);
  await rejected(second, move, "not_playing");

  await allowInsert(stub);
  const returned = await enter(room, owner);
  expect(returned.initial.match).not.toBeNull();
  expect((await second.snapshot()).match).not.toBeNull();
});

it("開始前の画面から送った退室を断り、確認後の退室で抜ける", async () => {
  const { room, owner, stub } = await create();
  const first = await enter(room, owner);
  const second = await enter(room);
  fixShuffle();
  second.send({ type: "sit", profile: opponent });
  // 次の送信の前に着席の処理が済んだことを別の接続で確かめる。
  expect((await second.snapshot()).match).not.toBeNull();
  first.send({ type: "leave", started: false });
  expect((await first.snapshot()).match).not.toBeNull();
  expect(await first.message()).toEqual({ type: "rejected", request: "leave", reason: "started" });
  expect((await stored(stub)).events).toHaveLength(1);

  first.send({ type: "leave", started: true });
  await first.closed(1000);
  const ended = await second.snapshot();
  expect(ended.players[0].left).toBe(true);
  expect(view(ended).game.withdrawn).toEqual({ seat: 0, reason: "left" });
});

it("期限の保存後に退室の保存だけが失敗しても、残った全接続に時間切れを配信する", async () => {
  const now = freeze();
  const { room, first, second, owner, stub } = await started();
  const observer = await enter(room);
  const duplicate = await enter(room, owner);
  const before = await stored(stub);
  await runInDurableObject(stub, (_, { storage }) => {
    const original = storage.transactionSync.bind(storage);
    let transactions = 0;
    vi.spyOn(storage, "transactionSync").mockImplementation((callback) =>
      original(() => {
        const result = callback();
        if (++transactions === 2) throw new Error("test leave persistence failure");
        return result;
      }),
    );
  });
  now.mockReturnValue(deadline);
  first.send({ type: "leave", started: true });
  await first.closed(1011);
  const receivers = [second, observer, duplicate];
  for (const client of receivers) client.send({ type: "sit", profile });
  for (const client of receivers) {
    const snapshot = await client.snapshot();
    expect(view(snapshot).game.withdrawn).toEqual({ seat: 0, reason: "timeout" });
    expect(snapshot.players[0]).toMatchObject({ left: false, connected: true });
    expect(await client.message()).toEqual({ type: "rejected", request: "sit", reason: "started" });
  }
  const after = await stored(stub);
  expect(after.room).toEqual(before.room);
  expect(after.events).toHaveLength(before.events.length + 2);
  expect(after.alarm).toBe(heartbeatAlarm);
});

it("退室を一度だけ配信し、最後の退室後は記録を残して同じ番号を閉じる", async () => {
  const { room, first, second, owner, stub } = await started();
  const observer = await enter(room);
  const duplicate = await enter(room, owner);
  first.send({ type: "leave", started: true });
  await Promise.all([first.closed(1000), duplicate.closed(1000)]);
  for (const snapshot of await Promise.all([second.snapshot(), observer.snapshot()])) {
    expect(view(snapshot).game.withdrawn).toEqual({ seat: 0, reason: "left" });
    expect(snapshot.players[0]).toMatchObject({ left: true, connected: false });
  }
  await rejected(second, move, "not_your_turn");
  const returning = await enter(room, owner);
  expect(returning.initial).toMatchObject({
    you: 0,
    players: [
      { left: true, connected: false },
      { left: false, connected: true },
    ],
  });
  expect(view(returning.initial).game.withdrawn).toEqual({ seat: 0, reason: "left" });
  await rejected(second, move, "not_your_turn");
  await rejected(observer, move, "spectator");
  await rejected(returning, move, "not_your_turn");
  const pending = await connect(room);
  const before = await stored(stub);
  second.send({ type: "leave", started: true });
  await Promise.all([
    second.closed(1000),
    observer.closed(4404),
    returning.closed(4404),
    pending.closed(4404),
  ]);
  await evictDurableObject(stub);
  await (await connect(room)).closed(4404);
  expect(await stored(stub)).toMatchObject({
    events: before.events,
    alarm: null,
    room: { players: [{ left: true }, { left: true }] },
  });
  await runInDurableObject(stub, (instance: Room) => {
    expect(() => instance.create({ game: "reversi", settings, seatCount: 2, players: [] })).toThrow(
      "Room already exists",
    );
  });
});

it("3席で1人だけ退室し、残った席の番と期限を保って対局が続く", async () => {
  const { room, owner, stub } = await create({ game: "secret", seatCount: 3 });
  const a = await enter(room, owner);
  const b = await enter(room);
  const thirdKey = key();
  const c = await enter(room, thirdKey);
  b.send({ type: "sit", profile: opponent });
  await Promise.all([a.snapshot(), b.snapshot(), c.snapshot()]);
  c.send({ type: "sit", profile });
  const initial = await Promise.all([a.snapshot(), b.snapshot(), c.snapshot()]);
  c.send({ type: "act", turn: 1, action: "private choice" });
  expect((await c.snapshot()).match?.view).toMatchObject({ choice: "private choice" });
  const before = await stored(stub);
  c.send({ type: "leave", started: true });
  await c.closed(1000);
  for (const [index, snapshot] of (await Promise.all([a.snapshot(), b.snapshot()])).entries()) {
    expect(snapshot.match).toEqual(initial[index].match);
    expect(snapshot.players[initial[2].you as number]).toMatchObject({
      left: true,
      connected: false,
    });
  }
  const after = await stored(stub);
  expect(after.alarm).toBe(before.alarm);
  expect(JSON.parse(after.events.at(-1)!.event)).toMatchObject({
    type: "withdraw",
    reason: "left",
  });
  const returned = await enter(room, thirdKey);
  const seat = initial[2].you as number;
  expect(returned.initial).toMatchObject({
    you: seat,
    match: { turn: null, view: { choice: "private choice" } },
  });
  expect(returned.initial.players[seat]).toMatchObject({ left: true, connected: false });
  await rejected(a, { type: "sit", profile }, "started");
  await rejected(b, { type: "sit", profile }, "started");
  await rejected(returned, { type: "act", turn: 1, action: "return" }, "not_your_turn");
  await rejected(returned, { type: "resign" }, "not_playing");
  a.send({ type: "act", turn: 1, action: "continue" });
  expect((await a.snapshot()).match).toMatchObject({ view: { choice: "continue", outcome: null } });
  await rejected(b, { type: "sit", profile }, "started");
});

it("期限の更新後に取引が失敗しても Alarm は前の時刻に戻る", async () => {
  const now = freeze();
  const { room, owner, first, second, stub } = await started();
  const before = await stored(stub);
  const rolledBack = Promise.withResolvers<number | null>();
  await runInDurableObject(stub, (_, { storage }) => {
    const original = storage.transactionSync.bind(storage);
    vi.spyOn(storage, "transactionSync").mockImplementationOnce((callback) => {
      try {
        return original(() => {
          callback();
          throw new Error("test failure after alarm update");
        });
      } finally {
        rolledBack.resolve(storage.getAlarm());
      }
    });
  });
  now.mockReturnValue(startTime + 100);
  first.send(move);
  await first.closed(1011);
  await second.snapshot();
  expect(await rolledBack.promise).toBe(before.alarm);
  const after = await stored(stub);
  expect(after.events).toEqual(before.events);
  expect(after.room).toMatchObject({ started: true, players: [{ left: false }, { left: false }] });
  const returned = await enter(room, owner);
  await second.snapshot();
  returned.send(move);
  await Promise.all([returned.snapshot(), second.snapshot()]);
  expect((await stored(stub)).alarm).toBe(deadline + 100);
});
