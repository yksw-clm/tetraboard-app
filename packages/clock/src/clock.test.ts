import {
  act,
  expire,
  replay,
  startMatch,
  withdraw,
  type Game,
  type MatchRecord,
  type Step,
  type Seat,
  type Side,
  type Turn,
  type Viewer,
  type WithdrawReason,
} from "@tetraboard/game-core";
import { expect, test } from "vitest";
import { withClock, type Clocked, type ClockedState, type ClockSettings } from "./index.ts";

interface State {
  readonly turns: readonly Turn[];
  readonly active: readonly Seat[];
  readonly outcome: readonly Side[] | null;
}

type Event =
  | { readonly type: "turns"; readonly turns: readonly Turn[] }
  | { readonly type: "withdrawn"; readonly seat: Seat; readonly reason: WithdrawReason }
  | { readonly type: "marker" }
  | { readonly type: "finished"; readonly outcome: readonly Side[]; readonly keepTurn?: true };

interface Types {
  settings: "test";
  state: State;
  action: readonly Turn[];
  event: Event;
  view: Viewer;
}

const game: Game<Types> = {
  parseSettings: (input) => (input === "test" ? input : null),
  seatCounts: () => [3],
  initialState: () => ({ turns: [], active: [0, 1, 2], outcome: null }),
  start: () => [{ type: "turns", turns: [{ seat: 0, number: 1 }] }],
  parseAction: (input) => (Array.isArray(input) ? input : null),
  decide(state, _seat, turns) {
    if (turns.length > 0) return { ok: true, events: [{ type: "turns", turns }] };
    return {
      ok: true,
      events: [
        { type: "finished", outcome: state.active.map((seat) => ({ seats: [seat], rank: 1 })) },
      ],
    };
  },
  withdraw(state, seat, reason) {
    if (!state.active.includes(seat)) return [];
    const events: Event[] = [{ type: "withdrawn", seat, reason }];
    const active = state.active.filter((other) => other !== seat);
    if (active.length === 1) {
      events.push({
        type: "finished",
        outcome: [
          { seats: active, rank: 1 },
          { seats: [0, 1, 2].filter((other) => other !== active[0]), rank: 2 },
        ],
      });
    } else if (state.turns[0]?.seat === seat) {
      events.push({ type: "turns", turns: [{ seat: active[0], number: 1 }] });
    }
    return events;
  },
  expire: () => [],
  apply(state, event) {
    switch (event.type) {
      case "turns":
        return { ...state, turns: event.turns };
      case "withdrawn":
        return { ...state, active: state.active.filter((seat) => seat !== event.seat) };
      case "marker":
        return state;
      case "finished":
        return { ...state, turns: event.keepTurn ? state.turns : [], outcome: event.outcome };
    }
  },
  turns: (state) => state.turns,
  deadline: () => null,
  outcome: (state) => state.outcome,
  view: (_state, viewer) => viewer,
};

const clocked = withClock(game);
const main = { type: "increment", mainMs: 1000, incrementMs: 0 } as const;
const increment = { ...main, incrementMs: 500 };
const byoyomi = { type: "byoyomi", mainMs: 1000, periodMs: 1000 } as const;
const perTurn = { ...byoyomi, mainMs: 0 };
const at = (now: number) => ({ now, random: () => 0 });

function start(clock: ClockSettings = increment) {
  return startMatch(clocked, { clock, game: "test" }, 3, at(0));
}

function play(state: ClockedState<Types>, now: number, ...turns: Turn[]) {
  const [{ seat, number }] = clocked.turns(state);
  const step = act(clocked, state, { seat, turn: number, action: turns }, at(now));
  if (!step.ok) throw new Error(step.reason);
  return step;
}

test.each([
  main,
  increment,
  byoyomi,
  perTurn,
  { ...increment, mainMs: 86_400_000, incrementMs: 86_400_000 },
  { ...byoyomi, mainMs: 86_400_000, periodMs: 86_400_000 },
])("設定を受け取り余分な項目を捨てる (%j)", (clock) => {
  expect(
    clocked.parseSettings({ clock: { ...clock, extra: true }, game: "test", extra: true }),
  ).toEqual({ clock, game: "test" });
});

test("不正な設定を断る", () => {
  const clocks = [
    null,
    { ...main, type: "unknown" },
    { ...main, mainMs: 999 },
    { ...main, mainMs: 86_400_001 },
    { ...main, incrementMs: -1 },
    { ...main, incrementMs: 86_400_001 },
    { ...main, incrementMs: 0.5 },
    { ...main, mainMs: "1000" },
    { ...byoyomi, mainMs: -1 },
    { ...byoyomi, mainMs: 86_400_001 },
    { ...byoyomi, periodMs: 999 },
    { ...byoyomi, periodMs: 86_400_001 },
  ];
  for (const clock of clocks) expect(clocked.parseSettings({ clock, game: "test" })).toBeNull();
  expect(clocked.parseSettings({ game: "test" })).toBeNull();
  expect(clocked.parseSettings({ clock: main, game: "bad" })).toBeNull();
});

test.each([
  { clock: main, remainingMs: [750, 1000, 1000], deadline: 1250 },
  { clock: increment, remainingMs: [1250, 1000, 1000], deadline: 1250 },
  { clock: perTurn, remainingMs: [0, 0, 0], deadline: 1250 },
  { clock: byoyomi, remainingMs: [750, 1000, 1000], deadline: 2250 },
])("各方式で1手の時間を精算する ($clock)", ({ clock, remainingMs, deadline }) => {
  const step = play(start(clock).state, 250, { seat: 1, number: 1 });
  expect(step.state.clock).toEqual({ remainingMs, running: { seat: 1, deadline } });
});

test("持ち時間を使い切る手と次の手に秒読みが付く", () => {
  const entered = play(start(byoyomi).state, 1500, { seat: 0, number: 2 });
  expect(entered.state.clock).toEqual({
    remainingMs: [0, 1000, 1000],
    running: { seat: 0, deadline: 2500 },
  });
  const next = play(entered.state, 2400, { seat: 0, number: 3 });
  expect(next.state.clock).toEqual({
    remainingMs: [0, 1000, 1000],
    running: { seat: 0, deadline: 3400 },
  });
});

test.each([
  { clock: main, deadline: 1000 },
  { clock: byoyomi, deadline: 2000 },
])("期限の直前は操作でき、期限ちょうどは時間切れになる ($clock)", ({ clock, deadline }) => {
  const { state } = start(clock);
  expect(play(state, deadline - 1, { seat: 1, number: 1 }).ok).toBe(true);
  expect(() => play(state, deadline, { seat: 1, number: 1 })).toThrow("先に expire");
  expect(expire(clocked, state, at(deadline)).events[0]).toEqual({
    type: "game",
    event: { type: "withdrawn", seat: 0, reason: "timeout" },
    clock: null,
  });
});

test("遅れた時間切れでは番の席だけ離脱し、処理時刻から次の時計を動かす", () => {
  const step = expire(clocked, start().state, at(1700));
  expect(step.events).toEqual([
    { type: "game", event: { type: "withdrawn", seat: 0, reason: "timeout" }, clock: null },
    {
      type: "game",
      event: { type: "turns", turns: [{ seat: 1, number: 1 }] },
      clock: { remainingMs: [0, 1000, 1000], running: { seat: 1, deadline: 2700 } },
    },
  ]);
  expect(step.state.game.active).toEqual([1, 2]);
  expect(clocked.outcome(step.state)).toBeNull();
});

test("番でない席の離脱と番を進めない操作では時計の更新がない", () => {
  const { state } = start();
  const left = withdraw(clocked, state, 2, "left", at(100));
  expect(left.events.map((event) => event.clock)).toEqual([null]);
  expect(left.state.clock).toBe(state.clock);
  const same = play(left.state, 200, { seat: 0, number: 1 });
  expect(same.events.map((event) => event.clock)).toEqual([null]);
  expect(same.state.clock).toBe(state.clock);
});

test("同じ席でも番号が進めば精算し、同じ番号でも席が変われば切り替える", () => {
  const sameSeat = play(start().state, 200, { seat: 0, number: 2 });
  expect(sameSeat.state.clock).toEqual({
    remainingMs: [1300, 1000, 1000],
    running: { seat: 0, deadline: 1500 },
  });
  const nextSeat = play(sameSeat.state, 400, { seat: 1, number: 2 });
  expect(nextSeat.state.clock).toEqual({
    remainingMs: [1600, 1000, 1000],
    running: { seat: 1, deadline: 1400 },
  });
});

test.each(["resigned", "left"] as const)("番の席の離脱では加算しない (%s)", (reason) => {
  const step = withdraw(clocked, start().state, 0, reason, at(250));
  expect(step.events[0]).toEqual({
    type: "game",
    event: { type: "withdrawn", seat: 0, reason },
    clock: null,
  });
  expect(step.state.clock).toEqual({
    remainingMs: [750, 1000, 1000],
    running: { seat: 1, deadline: 1250 },
  });
});

test("中のゲームが断った理由をそのまま返す", () => {
  const decision = { ok: false, reason: "rejected" } as const;
  const rejecting = withClock({ ...game, decide: () => decision });
  expect(act(rejecting, start().state, { seat: 0, turn: 1, action: [] }, at(100))).toBe(decision);
});

test("開始前と終局後には時計が止まる", () => {
  const initial = clocked.initialState({ clock: main, game: "test" }, 3);
  expect(initial.clock).toEqual({ remainingMs: [1000, 1000, 1000], running: null });
  expect(clocked.deadline(initial)).toBeNull();
  const ended = play(start(main).state, 250);
  expect(ended.state.clock).toEqual({ remainingMs: [750, 1000, 1000], running: null });
  expect(clocked.deadline(ended.state)).toBeNull();
});

test("開始時の出来事が空なら、初期状態に番があっても断る", () => {
  const ready = withClock<Types>({
    ...game,
    initialState: (settings, count) => ({
      ...game.initialState(settings, count),
      turns: [{ seat: 0, number: 1 }],
    }),
    start: () => [],
  });
  expect(() => startMatch(ready, { clock: main, game: "test" }, 3, at(200))).toThrow(
    "開始時に出来事が必要",
  );
});

test("初期状態に番があれば、番を変えない開始の出来事に時計を付ける", () => {
  const ready = withClock<Types>({
    ...game,
    initialState: (settings, count) => ({
      ...game.initialState(settings, count),
      turns: [{ seat: 0, number: 1 }],
    }),
    start: () => [{ type: "marker" }],
  });
  expect(startMatch(ready, { clock: main, game: "test" }, 3, at(200)).events).toEqual([
    {
      type: "game",
      event: { type: "marker" },
      clock: { remainingMs: [1000, 1000, 1000], running: { seat: 0, deadline: 1200 } },
    },
  ]);
});

function checkScenes(state: ClockedState<Types>, step: Step<Clocked<Types>>) {
  const scenes = step.events.map((event) => {
    state = clocked.apply(state, event);
    const [turn] = clocked.turns(state);
    const running = clocked.view(state, "spectator").clock.running;
    const seat = clocked.outcome(state) === null ? (turn?.seat ?? null) : null;
    expect(running?.seat ?? null).toBe(seat);
    return state.clock;
  });
  expect(state).toEqual(step.state);
  return scenes;
}

const marker: Event = { type: "marker" };
const noTurn: Event = { type: "turns", turns: [] };
const firstTurn: Event = { type: "turns", turns: [{ seat: 0, number: 1 }] };
const nextTurn: Event = { type: "turns", turns: [{ seat: 1, number: 1 }] };
const anotherTurn: Event = { type: "turns", turns: [{ seat: 2, number: 1 }] };
const finish: Event = {
  type: "finished",
  outcome: [{ seats: [0, 1, 2], rank: 1 }],
  keepTurn: true,
};

function playEvents(state: ClockedState<Types>, events: readonly Event[]) {
  const scripted = withClock<Types>({ ...game, decide: () => ({ ok: true, events }) });
  const step = act(scripted, state, { seat: 0, turn: 1, action: [] }, at(250));
  if (!step.ok) throw new Error(step.reason);
  return step;
}

test.each([
  { name: "次の番のあとに別の出来事", events: [nextTurn, marker], seats: [1, 1] },
  { name: "番を消してから次の番", events: [noTurn, nextTurn], seats: [null, 1] },
  { name: "途中で別の席の番", events: [anotherTurn, nextTurn], seats: [2, 1] },
  { name: "終局のあとに番を消す", events: [finish, noTurn], seats: [null, null] },
  { name: "番を消してから終局", events: [noTurn, finish], seats: [null, null] },
])("操作の各場面で番と時計が一致する ($name)", ({ events, seats }) => {
  const { state } = start();
  const clocks = checkScenes(state, playEvents(state, events));
  expect(clocks.map((clock) => clock.running?.seat ?? null)).toEqual(seats);
  expect(clocks.map((clock) => clock.remainingMs)).toEqual(seats.map(() => [1250, 1000, 1000]));
});

test.each([increment, byoyomi])(
  "操作や他席の離脱で同じ番を出し直すと元の時計に戻る (%j)",
  (clock) => {
    const { state } = start(clock);
    const events = [noTurn, firstTurn];
    const scripted = withClock<Types>({
      ...game,
      withdraw: (current, seat, reason, context) => [
        ...game.withdraw(current, seat, reason, context),
        ...events,
      ],
    });
    const afterAction = checkScenes(state, playEvents(state, events));
    const afterWithdraw = checkScenes(state, withdraw(scripted, state, 2, "left", at(250)));
    const stopped = { remainingMs: [750, 1000, 1000], running: null };
    expect(afterAction).toEqual([stopped, state.clock]);
    expect(afterWithdraw).toEqual([state.clock, stopped, state.clock]);
  },
);

test("開始時に番を知らせる出来事の前後も番と時計が一致する", () => {
  const scripted = withClock<Types>({ ...game, start: () => [marker, firstTurn, marker] });
  const settings = { clock: main, game: "test" } as const;
  const initial = scripted.initialState(settings, 3);
  const step = startMatch(scripted, settings, 3, at(200));
  expect(checkScenes(initial, step).map((clock) => clock.running?.seat ?? null)).toEqual([
    null,
    0,
    0,
  ]);
  expect(step.events.map(({ clock }) => clock?.running?.deadline ?? null)).toEqual([
    null,
    1200,
    null,
  ]);
});

test.each([
  {
    ...game,
    start: () => [
      {
        type: "turns",
        turns: [
          { seat: 0, number: 1 },
          { seat: 1, number: 1 },
        ],
      },
    ],
  } satisfies Game<Types>,
  { ...game, deadline: () => 123 },
])("複数の番や独自の期限があるゲームを断る", (incompatible) => {
  expect(() =>
    startMatch(withClock(incompatible), { clock: main, game: "test" }, 3, at(0)),
  ).toThrow("ゲーム自体の期限");
});

test("途中で同時に2席に番を渡す操作を断る", () => {
  const twoTurns: Event = {
    type: "turns",
    turns: [
      { seat: 0, number: 2 },
      { seat: 1, number: 1 },
    ],
  };
  expect(() => playEvents(start().state, [twoTurns, nextTurn])).toThrow("同時に1席");
});

test("保存した時計を計算し直さず再生し、未知の出来事を断る", () => {
  const record: MatchRecord<Clocked<Types>> = JSON.parse(`{
    "settings": {"clock":{"type":"increment","mainMs":1000,"incrementMs":0},"game":"test"},
    "seatCount": 3,
    "events": [
      {"type":"game","event":{"type":"turns","turns":[{"seat":0,"number":1}]},"clock":{"remainingMs":[4321,5678,9876],"running":{"seat":0,"deadline":12345}}}
    ]
  }`);
  const state = replay(clocked, record);
  expect(state.clock).toEqual({
    remainingMs: [4321, 5678, 9876],
    running: { seat: 0, deadline: 12345 },
  });
  expect(clocked.deadline(state)).toBe(12345);
  expect(() => clocked.apply(state, JSON.parse('{"type":"unknown"}'))).toThrow("未知の");
});

test.each([0, 1, "spectator"] as const)(
  "view は受け手 %s を引き継ぎ、時計の設定を含む",
  (viewer) => {
    const { state } = start(byoyomi);
    expect(clocked.view(state, viewer)).toEqual({
      game: viewer,
      clock: { ...state.clock, settings: byoyomi },
    });
  },
);
