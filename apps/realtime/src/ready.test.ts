import {
  abortAllDurableObjects,
  evictDurableObject,
  runDurableObjectAlarm,
  runInDurableObject,
} from "cloudflare:test";
import { afterEach, beforeEach, expect, it, vi, type MockInstance } from "vitest";
import type { ClientMessage } from "@tetraboard/protocol";
import { connect, create, enter, saveProfile, readyAll, settings } from "./room-test-client.ts";
import type { RoomInfo } from "./room-info.ts";

vi.mock("./games.ts", async (original) => {
  const { games } = await original<typeof import("./games.ts")>();
  const { secretGame } = await import("./match-test-games.ts");
  const variableSeats: typeof secretGame = {
    ...secretGame,
    parseSettings: (input) =>
      input !== null &&
      typeof input === "object" &&
      "seats" in input &&
      (input.seats === 2 || input.seats === 3)
        ? { seats: input.seats }
        : null,
    seatCounts: (parsed) => ["seats" in parsed && parsed.seats === 3 ? 3 : 2],
  };
  return { games: { ...games, variableSeats } };
});

type Client = Awaited<ReturnType<typeof enter>>;
type Stub = Awaited<ReturnType<typeof create>>["stub"];

const ready = { type: "ready", settingsVersion: 0, memberId: 1 } as const;
const unready = { type: "unready" } as const;
const leave = { type: "leave", started: false } as const;
const changed = { ...settings, clock: { ...settings.clock, mainMs: 120_000 } };
const change = { type: "changeSettings", settings: changed } as const;

let start: number;
let now: MockInstance<typeof Date.now>;

beforeEach(() => {
  start = Date.now();
  now = vi.spyOn(Date, "now").mockReturnValue(start);
});
afterEach(() => vi.restoreAllMocks());

function at(ms: number) {
  now.mockReturnValue(start + ms);
}

function snapshots(...clients: Client[]) {
  return Promise.all(clients.map((client) => client.snapshot()));
}

async function seat(client: Client, ...witnesses: Client[]) {
  client.sit();
  return snapshots(client, ...witnesses);
}

async function filled(input?: Parameters<typeof create>[0]) {
  const room = await create(input);
  const a = await enter(room.room, room.owner);
  const guest = await saveProfile();
  const b = await enter(room.room, guest);
  const [seated] = await seat(b, a);
  const remove = { type: "remove", memberId: seated.players[1].memberId } as const;
  return { ...room, a, b, guest, remove };
}

async function counting() {
  const room = await filled();
  await readyAll([room.a, room.b]);
  return room;
}

async function rejection(client: Client, request: ClientMessage) {
  client.send(request);
  const message = await client.message();
  expect(message).toMatchObject({ type: "rejected", request: request.type });
  return message.type === "rejected" ? message.reason : undefined;
}

it("満席でも1人だけ準備完了なら始まらない", async () => {
  const { a, b, room } = await filled();
  a.ready();
  await snapshots(a, b);

  at(3_001);
  expect((await enter(room)).initial).toMatchObject({
    startsAt: null,
    match: null,
    players: [{ ready: true }, { ready: false }],
  });
});

it("休止を挟んでも3秒ちょうどで始まる", async () => {
  const { a, b, room, stub } = await filled();
  const [waiting] = await readyAll([a, b]);
  expect(waiting).toMatchObject({ startsAt: start + 3_000, match: null });
  await evictDurableObject(stub);

  at(2_999);
  expect((await enter(room)).initial).toMatchObject({ startsAt: start + 3_000, match: null });

  at(3_000);
  expect(await rejection(a, unready)).toBe("started");
  expect(await a.snapshot()).toMatchObject({
    startsAt: null,
    match: expect.any(Object),
    players: [{ ready: false }, { ready: false }],
  });
});

it.each([
  { label: "取り消し", act: ({ b }: Awaited<ReturnType<typeof counting>>) => b.send(unready) },
  {
    label: "切断",
    act: async ({ b }) => {
      b.socket.close(1000);
      await b.closed(1000);
    },
  },
  { label: "席の取り外し", act: ({ a, remove }) => a.send(remove) },
  { label: "設定変更", act: ({ a }) => a.send(change), hostReady: false },
  {
    label: "退室",
    act: async ({ b }) => {
      b.send(leave);
      await b.closed(1000);
    },
  },
] satisfies {
  label: string;
  act: (room: Awaited<ReturnType<typeof counting>>) => void | Promise<void>;
  hostReady?: boolean;
}[])("秒読み中の$labelで止まる", async ({ act, hostReady = true }) => {
  const room = await counting();
  at(1_000);

  await act(room);

  const stopped = await room.a.snapshot();
  expect(stopped).toMatchObject({ startsAt: null, match: null });
  expect(stopped.players[0].ready).toBe(hostReady);
});

it("秒読みを取り消して再び全員が準備完了になると3秒から数える", async () => {
  const { a, b, room } = await counting();
  at(1_000);
  b.send(unready);
  await snapshots(a, b);

  at(2_000);
  b.ready();

  expect(await a.snapshot()).toMatchObject({ startsAt: start + 5_000, match: null });
  at(3_000);
  expect((await enter(room)).initial).toMatchObject({ startsAt: start + 5_000, match: null });
});

async function runAlarm(stub: Stub) {
  expect(await runDurableObjectAlarm(stub)).toBe(true);
}

it.each(["先に入室", "先に Alarm"])("秒読み中に再起動すると%sでも始まらない", async (order) => {
  const { a, b, room, owner, stub } = await counting();
  await abortAllDurableObjects();
  await Promise.all([a.closed(1006), b.closed(1006)]);

  at(3_001);
  if (order === "先に Alarm") await runAlarm(stub);
  expect((await enter(room, owner)).initial).toMatchObject({
    startsAt: null,
    match: null,
    players: [{ ready: false }, { ready: false }],
  });
});

it("古い設定の準備完了を断り、新しい版なら受け付ける", async () => {
  const { a, b } = await filled();
  a.send(change);
  expect(await b.snapshot()).toMatchObject({ settings: changed, settingsVersion: 1 });
  expect(await rejection(b, { ...ready, memberId: 2 })).toBe("settings_changed");

  b.ready();
  expect(await b.snapshot()).toMatchObject({ players: [{ ready: false }, { ready: true }] });
});

it("設定を変更するとホストを含め全員の準備完了が外れる", async () => {
  const { a, b } = await counting();

  a.send(change);
  expect(await b.snapshot()).toMatchObject({
    settings: changed,
    settingsVersion: 1,
    startsAt: null,
    players: [{ ready: false }, { ready: false }],
  });
});

it("同じ設定や準備完了の再送では何も届かない", async () => {
  const { a, b } = await counting();

  a.send({ type: "changeSettings", settings });
  a.ready();
  expect(await rejection(a, { type: "remove", memberId: a.initial.players[0].memberId })).toBe(
    "not_found",
  );
  b.send(unready);
  expect(await b.snapshot()).toMatchObject({
    settingsVersion: 0,
    players: [{ ready: true }, { ready: false }],
  });
});

it("別タブを閉じ、別の人が座っても準備完了は残る", async () => {
  const { room, owner } = await create();
  const a = await enter(room, owner);
  const tab = await enter(room, owner);
  a.ready();
  await snapshots(a, tab);
  tab.socket.close(1000);
  await tab.closed(1000);
  const b = await enter(room);
  const [joined] = await seat(b, a);
  expect(joined.players).toMatchObject([{ ready: true }, { ready: false }]);
});

it.each(["着席者", "観戦者"])("%sは設定変更も席の取り外しもできない", async (role) => {
  const { b, room, remove } = await filled();
  const client = role === "着席者" ? b : await enter(room);

  expect(await rejection(client, change)).toBe("not_host");
  expect(await rejection(client, remove)).toBe("not_host");
});

it("範囲外の持ち時間を断る", async () => {
  const { a } = await filled();
  const invalid = {
    ...change,
    settings: { ...settings, clock: { ...settings.clock, mainMs: -1 } },
  };
  expect(await rejection(a, invalid)).toBe("invalid_settings");
});

it("設定に対応する席数が違えば断る", async () => {
  const { a } = await filled({ game: "variableSeats", settings: { seats: 2 } });
  expect(await rejection(a, { ...change, settings: { seats: 3 } })).toBe("invalid_settings");
});

it.each(["changeSettings", "remove"])("秒読み後の %s より先に対局が始まる", async (operation) => {
  const { a, remove } = await counting();

  at(3_000);
  expect(await rejection(a, operation === "remove" ? remove : change)).toBe("started");
  expect(await a.snapshot()).toMatchObject({
    match: expect.any(Object),
    startsAt: null,
    settingsVersion: 0,
  });
});

it("席を外されると全タブで観戦者になり、再接続後も自分で参加するまで戻らない", async () => {
  const { a, b, guest, room, remove } = await filled();
  const tab = await enter(room, guest);

  a.send(remove);
  expect((await snapshots(b, tab)).map(({ you }) => you)).toEqual(["spectator", "spectator"]);
  await a.snapshot();
  const returned = await enter(room, guest);
  expect(returned.initial.you).toBe("spectator");
  const [seated] = await seat(returned, a, b, tab);
  expect(seated.you).toBe(1);
});

it("前の着席番号で入れ替わった別の人を外せない", async () => {
  const { a, b, room, remove } = await filled();
  b.send(leave);
  await b.closed(1000);
  await a.snapshot();
  const newcomer = await enter(room);
  await seat(newcomer, a);

  expect(await rejection(a, remove)).toBe("not_found");
});

it("ホストが退室すると次の着席者が引き継ぎ、抽選後も本人の席にホストが付く", async () => {
  const { a, b, room, owner } = await filled();
  a.send(leave);
  await a.closed(1000);
  expect(await b.snapshot()).toMatchObject({ you: 0, players: [{ host: true }] });
  const returned = await enter(room, owner);
  await seat(returned, b);
  expect(await rejection(returned, change)).toBe("not_host");
  b.send(change);
  await snapshots(b, returned);
  await readyAll([b, returned]);

  at(3_000);
  expect(await rejection(b, unready)).toBe("started");
  const started = await b.snapshot();
  expect(started.players[started.you as number]).toMatchObject({ host: true, memberId: 2 });
  expect(started.players.filter(({ host }) => host)).toHaveLength(1);
});

it("切断したホストは5分後に席を失い、次のホストと新しい人で始められる", async () => {
  const { a, b, room, stub } = await filled();
  a.socket.close(1000);
  await a.closed(1000);
  expect(await b.snapshot()).toMatchObject({
    players: [{ host: true, leavesAt: start + 300_000 }, { host: false }],
  });
  for (const elapsed of [80_000, 160_000, 240_000, 299_999]) {
    at(elapsed);
    expect(await rejection(b, change)).toBe("not_host");
  }

  at(300_000);
  expect(await runDurableObjectAlarm(stub)).toBe(true);
  expect(await b.snapshot()).toMatchObject({ you: 0, players: [{ host: true }] });
  const newcomer = await enter(room);
  await seat(newcomer, b);
  await readyAll([b, newcomer]);
  at(303_000);
  expect(await rejection(b, unready)).toBe("started");
  expect((await b.snapshot()).match).not.toBeNull();
});

async function startRecord(stub: Stub) {
  return runInDurableObject(stub, (_, { storage }) => ({
    startsAt: storage.kv.get<RoomInfo>("room")?.startsAt,
    events: storage.sql.exec("SELECT * FROM events").toArray(),
  }));
}

async function failStart(stub: Stub) {
  await runInDurableObject(stub, (_, { storage }) => {
    storage.sql.exec(
      "CREATE TRIGGER fail_start AFTER INSERT ON events BEGIN SELECT RAISE(ABORT, 'test start failure'); END",
    );
  });
}

it("開始の保存に失敗すると巻き戻り、復旧後の Alarm で開始できる", async () => {
  const { a, stub } = await counting();
  await failStart(stub);

  at(3_000);
  await expect(runDurableObjectAlarm(stub)).rejects.toThrow("test start failure");
  expect(await startRecord(stub)).toEqual({ startsAt: start + 3_000, events: [] });

  await runInDurableObject(stub, async (_, { storage }) => {
    storage.sql.exec("DROP TRIGGER fail_start");
    // テスト環境では失敗した Alarm の自動再試行は行われない。
    await storage.setAlarm(Date.now());
  });
  expect(await runDurableObjectAlarm(stub)).toBe(true);
  expect((await a.snapshot()).match).not.toBeNull();
});

it("開始の保存に失敗し続けると送信者を1011で閉じて待機に戻る", async () => {
  const { a, b, stub } = await counting();
  await failStart(stub);

  at(3_000);
  await expect(runDurableObjectAlarm(stub)).rejects.toThrow("test start failure");

  a.send(unready);
  await a.closed(1011);
  expect(await b.snapshot()).toMatchObject({
    startsAt: null,
    match: null,
    players: [{ ready: false }, { ready: true }],
  });
  expect(await startRecord(stub)).toEqual({ startsAt: null, events: [] });
});

it("Alarm が遅れても先手の持ち時間は全て残る", async () => {
  const { a, stub } = await counting();

  at(15_000);
  expect(await runDurableObjectAlarm(stub)).toBe(true);
  const snapshot = await a.snapshot();
  expect(snapshot.now).toBe(start + 15_000);
  expect(snapshot.match?.view).toMatchObject({ clock: { running: { deadline: start + 75_000 } } });
});

it.each([
  ["sit", '{"type":"sit"}'],
  ["ready の版", '{"type":"ready","settingsVersion":"0","memberId":1}'],
  ["ready の番号", '{"type":"ready","settingsVersion":0}'],
  ["changeSettings", '{"type":"changeSettings"}'],
  ["remove", '{"type":"remove","memberId":"2"}'],
])("形の誤った %s を4400で閉じる", async (_, data) => {
  const { a } = await filled();

  a.socket.send(data);
  expect(await a.next()).toMatchObject({ type: "close", code: 4400 });
});

it("入室前の unready は4400で閉じる", async () => {
  const { room } = await create();
  const pending = await connect(room);

  pending.send(unready);
  expect(await pending.next()).toMatchObject({ type: "close", code: 4400 });
});

it("秒読み中に最後の合図から90秒たつと準備完了が外れる", async () => {
  const { a, b, room, owner, stub } = await filled();
  a.ready();
  await snapshots(a, b);
  at(88_000);
  b.ready();
  const [countdown] = await snapshots(a, b);
  expect(countdown.startsAt).toBe(start + 91_000);

  at(90_000);
  await runAlarm(stub);
  await a.closed(4408);
  expect(await b.snapshot()).toMatchObject({
    startsAt: null,
    match: null,
    players: [{ ready: false, connected: false }, { ready: true }],
  });
  expect((await enter(room, owner)).initial.players[0].ready).toBe(false);
});

it("秒読みを過ぎてから画面を閉じると対局中の切断になる", async () => {
  const { a, b } = await counting();

  at(3_000);
  b.socket.close(1000);
  await b.closed(1000);
  const snapshot = await a.snapshot();
  expect(snapshot.match).not.toBeNull();
  expect(snapshot.players.find(({ memberId }) => memberId === 2)).toMatchObject({
    connected: false,
    leavesAt: start + 63_000,
  });
});

it("観戦者には待機中は spectator、開始後は started を先に返す", async () => {
  const { a, b, room } = await filled();
  const observer = await enter(room);
  expect(await rejection(observer, ready)).toBe("spectator");
  expect(await rejection(observer, unready)).toBe("spectator");
  await readyAll([a, b], [observer]);

  at(3_000);
  expect(await rejection(observer, ready)).toBe("started");
  expect((await observer.snapshot()).match).not.toBeNull();
  expect(await rejection(observer, unready)).toBe("started");
});

it("別のタブで座り直すと、前の席の画面からの準備完了を断る", async () => {
  const { a, b, room, guest, remove } = await filled();
  const tab = await enter(room, guest);
  a.send(remove);
  await snapshots(a, tab);
  await seat(tab, a);

  b.ready();
  for (const you of ["spectator", 1]) expect((await b.snapshot()).you).toBe(you);
  expect(await b.message()).toMatchObject({ type: "rejected", reason: "seat_changed" });

  b.ready();
  expect((await a.snapshot()).players[1].ready).toBe(true);
});

it("席を外される前に押した参加は、外されたあとにつないでも断り、押し直すと座れる", async () => {
  const { a, b, room, guest, remove, stub } = await filled();
  const pressed = { type: "sit", removals: b.initial.removals } as const;
  a.send(remove);
  await a.snapshot();
  await evictDurableObject(stub);
  const returned = await enter(room, guest);
  expect(returned.initial).toMatchObject({ you: "spectator", removals: pressed.removals + 1 });

  expect(await rejection(returned, pressed)).toBe("seat_changed");

  const [seated] = await seat(returned, a);
  expect(seated.you).toBe(1);
});

it("別の人が外される前に押した参加では、そのまま座れる", async () => {
  const { a, b, room, remove } = await filled();
  const observer = await enter(room);
  a.send(remove);
  await snapshots(a, b, observer);

  observer.send({ type: "sit", removals: observer.initial.removals });

  expect((await observer.snapshot()).you).toBe(1);
});
