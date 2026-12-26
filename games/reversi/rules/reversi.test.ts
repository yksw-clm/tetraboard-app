import { withClock, type Clocked } from "@tetraboard/clock";
import {
  act,
  expire,
  replay,
  startMatch,
  withdraw,
  type Game,
  type MatchRecord,
  type Step,
} from "@tetraboard/game-core";
import { expect, test } from "vitest";
import { reversi, type Event, type ReversiTypes, type State } from "./index.ts";

const context = { now: 0, random: () => 0 };
const settings = Object.freeze({});

function freeze<T>(value: T): T {
  if (value !== null && typeof value === "object") {
    for (const child of Object.values(value)) freeze(child);
    Object.freeze(value);
  }
  return value;
}

function start() {
  return startMatch(reversi, settings, 2, context);
}

function play(state: State, square: number): Step<ReversiTypes> {
  const [turn] = reversi.turns(state);
  const result = act(
    reversi,
    freeze(state),
    freeze({
      seat: turn.seat,
      turn: turn.number,
      action: { square },
    }),
    context,
  );
  if (!result.ok) throw new Error(result.reason);
  return result;
}

function squareOf(coordinate: string): number {
  return (Number(coordinate[1]) - 1) * 8 + coordinate.charCodeAt(0) - "a".charCodeAt(0);
}

const games = [
  {
    name: "盤が埋まり白が勝つ",
    moves:
      "f5 f4 d3 d6 d7 e3 g4 g3 h2 c3 b2 g5 d2 c4 h6 h4 b5 e6 e7 g6 g7 d1 e2 h3 e1 d8 c6 g2 h5 c7 e8 f8 b8 f6 c5 b6 f2 b3 a3 c8 a6 a4 g8 f1 f3 h8 b7 b4 f7 h7 a5 a1 b1 a7 c1 a2 g1 a8 c2 h1",
    score: [19, 45],
    skipped: [],
    outcome: [
      { seats: [1], rank: 1 },
      { seats: [0], rank: 2 },
    ],
  },
  {
    name: "同じ席の番を2回続けて飛ばす",
    moves:
      "f5 f4 c3 c4 g3 f6 g7 e6 d7 d3 b4 g6 h6 h8 e3 g5 h7 b3 g4 d6 e7 d8 c7 g2 h4 d2 d1 b5 a6 b8 b7 f8 a5 h5 h2 b2 b1 a1 c5 c8 f2 c6 b6 c2 e8 e1 a8 f3 c1 a7 g8 h1 e2 f1 a3 f7 g1 a4 h3 a2",
    score: [21, 43],
    skipped: [
      [58, 0],
      [59, 0],
    ],
    outcome: [
      { seats: [1], rank: 1 },
      { seats: [0], rank: 2 },
    ],
  },
  {
    name: "両席が同数で引き分ける",
    moves:
      "d3 e3 f2 e2 f4 c3 d6 g1 c2 c1 b1 f6 e6 e7 d2 c7 b3 c4 b8 d7 c5 a3 f7 f8 g2 b7 b2 a1 b4 b5 e8 f3 g6 f1 c8 e1 f5 h7 h5 h6 a6 g3 a2 g7 g4 h4 a4 a5 b6 a7 h2 g5 h3 d8 h8 a8 d1 c6 g8 h1",
    score: [32, 32],
    skipped: [[59, 1]],
    outcome: [
      { seats: [0], rank: 1 },
      { seats: [1], rank: 1 },
    ],
  },
  {
    name: "空きを残して白が勝つ",
    moves:
      "d3 c3 b3 e3 f6 c4 f3 c2 c5 g3 h3 e2 d1 f4 b5 e6 f5 b2 a1 g6 g7 g4 h7 g2 h4 g5 h5 a2 d7 c1 b1 h8 g1 c6 a4 e1 g8 h2 f1 h6 f7 f8 b7 f2 b4 a3 b6 b8 a5 d6 a7 e8 d8 e7 d2 a6 c7 a8 c8",
    score: [19, 44],
    skipped: [[58, 0]],
    outcome: [
      { seats: [1], rank: 1 },
      { seats: [0], rank: 2 },
    ],
  },
  {
    name: "白石がなくなり黒が勝つ",
    moves: "f5 d6 c5 f4 e3 f6 g5 e6 e7",
    score: [13, 0],
    skipped: [],
    outcome: [
      { seats: [0], rank: 1 },
      { seats: [1], rank: 2 },
    ],
  },
];

test.each(games)("$name", ({ moves, score, skipped, outcome }) => {
  let { state, events: startingEvents } = start();
  const events = [...startingEvents];
  const retries = [];
  const coordinates = moves.split(" ");
  for (const [index, coordinate] of coordinates.entries()) {
    const number = index + 1;
    const [turn] = reversi.turns(state);
    expect(turn.number).toBe(number);
    const step = play(state, squareOf(coordinate));
    const { state: next } = step;
    const skippedSeat = skipped.find(([move]) => move === number)?.[1] ?? null;
    const finished = number === coordinates.length;
    const nextTurn = { seat: skippedSeat === null ? 1 - turn.seat : turn.seat, number: number + 1 };
    const continuation: Event[] = finished
      ? [{ type: "finished", outcome }]
      : [{ type: "turnStarted", turn: nextTurn }];
    if (skippedSeat !== null) {
      continuation.unshift({ type: "passed", seat: skippedSeat });
      retries.push(
        act(
          reversi,
          freeze(next),
          {
            seat: turn.seat,
            turn: number,
            action: { square: squareOf(coordinates[index + 1]) },
          },
          context,
        ),
      );
    }
    expect(step.events[0]).toMatchObject({ type: "placed", seat: turn.seat });
    expect(step.events.slice(1)).toEqual(continuation);
    expect(reversi.view(next, "spectator").passed).toBe(skippedSeat);
    expect(reversi.turns(next)).toEqual(finished ? [] : [nextTurn]);
    expect(next.lastMove).toMatchObject({ seat: turn.seat, square: squareOf(coordinate) });
    expect(next.outcome).toEqual(number === coordinates.length ? outcome : null);
    expect(reversi.deadline(next)).toBeNull();
    events.push(...step.events);
    const record: MatchRecord<ReversiTypes> = JSON.parse(
      JSON.stringify({ settings, seatCount: 2, events }),
    );
    expect(replay(reversi, freeze(record))).toEqual(next);
    state = next;
  }
  expect(retries).toEqual(skipped.map(() => ({ ok: false, reason: "not_your_turn" })));
  expect([0, 1].map((seat) => state.board.filter((owner) => owner === seat).length)).toEqual(score);
  expect(reversi.outcome(state)).toEqual(outcome);
  expect(reversi.turns(state)).toEqual([]);
  expect(events.at(-1)).toEqual({ type: "finished", outcome });
  const occupied = new Set([27, 28, 35, 36, ...coordinates.map(squareOf)]);
  expect(state.board.map((owner) => owner !== null)).toEqual(
    Array.from({ length: 64 }, (_, square) => occupied.has(square)),
  );
});

test.each([
  { seat: 0, turn: 1, square: 27, reason: "illegal_move" },
  { seat: 0, turn: 1, square: 0, reason: "illegal_move" },
  { seat: 0, turn: 1, square: -1, reason: "illegal_move" },
  { seat: 0, turn: 1, square: 64, reason: "illegal_move" },
  { seat: 0, turn: 1, square: 19.5, reason: "invalid_action" },
  { seat: 0, turn: 1, square: "19", reason: "invalid_action" },
  { seat: 1, turn: 1, square: 19, reason: "not_your_turn" },
  { seat: 0, turn: 0, square: 19, reason: "not_your_turn" },
])("不正な手を断る ($seat, $turn, $square)", ({ seat, turn, square, reason }) => {
  const { state } = start();
  const original = JSON.stringify(state);
  expect(act(reversi, freeze(state), freeze({ seat, turn, action: { square } }), context)).toEqual({
    ok: false,
    reason,
  });
  expect(JSON.stringify(state)).toBe(original);
});

test.each([
  { seat: 0, reason: "resigned" },
  { seat: 1, reason: "resigned" },
  { seat: 1, reason: "left" },
  { seat: 0, reason: "disconnected" },
] as const)("席$seat の離脱 ($reason) で相手が勝つ", ({ seat, reason }) => {
  const { state } = start();
  const step = withdraw(reversi, freeze(state), seat, reason, context);
  const outcome = [
    { seats: [1 - seat], rank: 1 },
    { seats: [seat], rank: 2 },
  ];
  expect(step.events).toEqual([
    { type: "withdrew", seat, reason },
    { type: "finished", outcome },
  ]);
  expect(reversi.view(step.state, "spectator").withdrawn).toEqual({ seat, reason });
  expect(reversi.outcome(step.state)).toEqual(outcome);
  expect(reversi.turns(step.state)).toEqual([]);
  expect(reversi.deadline(step.state)).toBeNull();
  expect(withdraw(reversi, freeze(step.state), seat, reason, context)).toEqual({
    events: [],
    state: step.state,
  });
});

test("設定はオブジェクトから受け取り、余分な項目を捨てる", () => {
  expect(reversi.parseSettings(settings)).toEqual({});
  expect(reversi.parseSettings(Object.freeze({ extra: true }))).toEqual({});
  for (const input of [null, undefined, 1, "{}", true]) {
    expect(reversi.parseSettings(input)).toBeNull();
  }
  expect(reversi.seatCounts(settings)).toEqual([2]);
});

test("席0の番から始まり、期限による出来事は発生しない", () => {
  const { state, events } = start();
  const turn = { seat: 0, number: 1 };
  expect(events).toEqual([{ type: "turnStarted", turn }]);
  expect(reversi.turns(state)).toEqual([turn]);
  expect(reversi.deadline(state)).toBeNull();
  const later = { ...context, now: Number.MAX_SAFE_INTEGER };
  expect(reversi.expire(freeze(state), later)).toEqual([]);
  expect(expire(reversi, state, later)).toEqual({ state, events: [] });
});

test("現在の規則では置けない手も、記録された反転をそのまま再生する", () => {
  const record: MatchRecord<ReversiTypes> = JSON.parse(`{
    "settings": {},
    "seatCount": 2,
    "events": [
      {"type":"turnStarted","turn":{"seat":0,"number":1}},
      {"type":"placed","seat":0,"square":0,"flipped":[27,36]},
      {"type":"turnStarted","turn":{"seat":1,"number":2}}
    ]
  }`);
  expect(replay(reversi, freeze(record))).toEqual({
    board: [
      0,
      null,
      null,
      null,
      null,
      null,
      null,
      null,
      null,
      null,
      null,
      null,
      null,
      null,
      null,
      null,
      null,
      null,
      null,
      null,
      null,
      null,
      null,
      null,
      null,
      null,
      null,
      0,
      0,
      null,
      null,
      null,
      null,
      null,
      null,
      0,
      0,
      null,
      null,
      null,
      null,
      null,
      null,
      null,
      null,
      null,
      null,
      null,
      null,
      null,
      null,
      null,
      null,
      null,
      null,
      null,
      null,
      null,
      null,
      null,
      null,
      null,
      null,
      null,
    ],
    turn: { seat: 1, number: 2 },
    lastMove: { seat: 0, square: 0, flipped: [27, 36] },
    passed: null,
    withdrawn: null,
    outcome: null,
  });
});

test("未知の出来事を適用すると例外になる", () => {
  const event: Event = JSON.parse('{"type":"unknown"}');
  expect(() => reversi.apply(freeze(start().state), freeze(event))).toThrow(
    "未知のリバーシの出来事",
  );
});

const clocked = withClock(reversi);
const registry = { reversi: clocked } satisfies Record<string, Game>;
const timedSettings = {
  clock: { type: "increment", mainMs: 60_000, incrementMs: 0 },
  game: settings,
} as const;

test("持ち時間つきで同じ席の番を2回飛ばし、各手を再生できる", () => {
  const { moves, skipped, outcome } = games[1];
  function applyScene(
    state: Clocked<ReversiTypes>["state"],
    event: Clocked<ReversiTypes>["event"],
  ) {
    const scene = clocked.apply(freeze(state), event);
    const [turn] = clocked.turns(scene);
    const running = clocked.view(scene, "spectator").clock.running;
    expect(running?.seat ?? null).toBe(
      clocked.outcome(scene) === null ? (turn?.seat ?? null) : null,
    );
    return scene;
  }
  let { state, events: beginning } = startMatch(registry.reversi, timedSettings, 2, context);
  const events = [...beginning];
  let scene = beginning.reduce(applyScene, clocked.initialState(timedSettings, 2));
  expect(scene).toEqual(state);
  const passes = [];
  const passedScenes = [];
  for (const [index, coordinate] of moves.split(" ").entries()) {
    const [{ seat, number }] = clocked.turns(state);
    const step = act(
      clocked,
      freeze(state),
      { seat, turn: number, action: { square: squareOf(coordinate) } },
      { ...context, now: (index + 1) * 1000 },
    );
    if (!step.ok) throw new Error(step.reason);
    const passed = step.state.game.passed;
    if (passed !== null) {
      passes.push({
        move: index + 1,
        passed,
        turns: clocked.turns(step.state),
        spent: state.clock.remainingMs[passed] - step.state.clock.remainingMs[passed],
      });
    }
    for (const event of step.events) {
      scene = applyScene(scene, event);
      if (event.event.type === "passed") {
        passedScenes.push([index + 1, scene.game.passed]);
      }
    }
    expect(scene).toEqual(step.state);
    events.push(...step.events);
    const record: MatchRecord<Clocked<ReversiTypes>> = JSON.parse(
      JSON.stringify({ settings: timedSettings, seatCount: 2, events }),
    );
    expect(replay(clocked, freeze(record))).toEqual(step.state);
    state = step.state;
  }
  expect(passedScenes).toEqual(skipped);
  expect(passes).toEqual(
    skipped.map(([move, passed]) => ({
      move,
      passed,
      turns: [{ seat: 1 - passed, number: move + 1 }],
      spent: 0,
    })),
  );
  expect(clocked.outcome(state)).toEqual(outcome);
  expect(clocked.deadline(state)).toBeNull();
});

test("時間切れで相手が勝ち、view に離脱の理由が残る", () => {
  const { state } = startMatch(clocked, timedSettings, 2, context);
  const step = expire(clocked, freeze(state), { ...context, now: timedSettings.clock.mainMs });
  expect(clocked.outcome(step.state)).toEqual([
    { seats: [1], rank: 1 },
    { seats: [0], rank: 2 },
  ]);
  expect(clocked.view(step.state, "spectator").game.withdrawn).toEqual({
    seat: 0,
    reason: "timeout",
  });
});
