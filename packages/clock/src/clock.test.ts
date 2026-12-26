import {
  act,
  expire,
  replay,
  startMatch,
  withdraw,
  type Game,
  type MatchRecord,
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
  | { readonly type: "finished"; readonly outcome: readonly Side[] };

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
      case "finished":
        return { ...state, turns: [], outcome: event.outcome };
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
  });
});

test("遅れた時間切れでは番の席だけ離脱し、処理時刻から次の時計を動かす", () => {
  const step = expire(clocked, start().state, at(1700));
  expect(step.events).toEqual([
    { type: "game", event: { type: "withdrawn", seat: 0, reason: "timeout" } },
    { type: "game", event: { type: "turns", turns: [{ seat: 1, number: 1 }] } },
    {
      type: "clock",
      clock: { remainingMs: [0, 1000, 1000], running: { seat: 1, deadline: 2700 } },
    },
  ]);
  expect(step.state.game.active).toEqual([1, 2]);
  expect(clocked.outcome(step.state)).toBeNull();
});

test("番でない席の離脱と番を進めない操作では時計の出来事がない", () => {
  const { state } = start();
  const left = withdraw(clocked, state, 2, "left", at(100));
  expect(left.events.map((event) => event.type)).toEqual(["game"]);
  expect(left.state.clock).toBe(state.clock);
  const same = play(left.state, 200, { seat: 0, number: 1 });
  expect(same.events.map((event) => event.type)).toEqual(["game"]);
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

test("最初の番が初期状態にあっても start で時計を動かす", () => {
  const ready = withClock<Types>({
    ...game,
    initialState: (settings, count) => ({
      ...game.initialState(settings, count),
      turns: [{ seat: 0, number: 1 }],
    }),
    start: () => [],
  });
  expect(startMatch(ready, { clock: main, game: "test" }, 3, at(200)).events).toEqual([
    {
      type: "clock",
      clock: { remainingMs: [1000, 1000, 1000], running: { seat: 0, deadline: 1200 } },
    },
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
  expect(() => play(start().state, 100, { seat: 0, number: 2 }, { seat: 1, number: 1 })).toThrow(
    "同時に1席",
  );
});

test("保存した時計を計算し直さず再生し、未知の出来事を断る", () => {
  const record: MatchRecord<Clocked<Types>> = JSON.parse(`{
    "settings": {"clock":{"type":"increment","mainMs":1000,"incrementMs":0},"game":"test"},
    "seatCount": 3,
    "events": [
      {"type":"game","event":{"type":"turns","turns":[{"seat":0,"number":1}]}},
      {"type":"clock","clock":{"remainingMs":[4321,5678,9876],"running":{"seat":0,"deadline":12345}}}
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
