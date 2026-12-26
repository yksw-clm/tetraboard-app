import { withClock, type Clocked } from "@tetraboard/clock";
import {
  act,
  expire,
  replay,
  startMatch,
  withdraw,
  type Game,
  type MatchRecord,
} from "@tetraboard/game-core";
import { expect, test } from "vitest";
import { fourReversi, legalMoves, type FourReversiTypes, type State } from "./index.ts";

const context = { now: 0, random: () => 0 };
const settings = {};
const seats = [0, 1, 2, 3];
const start = () => startMatch(fourReversi, settings, 4, context);

function squareOf(coordinate: string): number {
  return (Number(coordinate[1]) - 1) * 8 + coordinate.charCodeAt(0) - "a".charCodeAt(0);
}

function play(state: State, square: number) {
  const [{ seat, number }] = fourReversi.turns(state);
  const result = act(fourReversi, state, { seat, turn: number, action: { square } }, context);
  if (!result.ok) throw new Error(result.reason);
  return result;
}

function perft(state: State, depth: number): number {
  if (depth === 0 || state.turn === null) return 1;
  return legalMoves(state, state.turn.seat).reduce(
    (count, square) => count + perft(play(state, square).state, depth - 1),
    0,
  );
}

test("初期配置と先手が決まっている", () => {
  const { state, events } = start();
  const expected = Array<number | null>(64).fill(null);
  for (const [seat, stones] of ["d3 e4", "d5 e6", "d4 c5", "f4 e5"].entries()) {
    for (const stone of stones.split(" ")) expected[squareOf(stone)] = seat;
  }
  expect(state.board).toEqual(expected);
  expect(events).toEqual([{ type: "turnStarted", turn: { seat: 0, number: 1 } }]);
  expect(fourReversi.seatCounts(settings)).toEqual([4]);
  expect(fourReversi.parseSettings({ extra: true })).toEqual({});
  expect(fourReversi.parseSettings(null)).toBeNull();
  expect(fourReversi.deadline(state)).toBeNull();
  expect(expire(fourReversi, state, { ...context, now: Number.MAX_SAFE_INTEGER }).events).toEqual(
    [],
  );
  for (const viewer of [...seats, "spectator"] as const) {
    expect(fourReversi.view(state, viewer)).toBe(state);
  }
});

test.each([
  { departed: null, leaves: [5, 18, 65, 258, 1616, 9798, 64693] },
  { departed: 0, leaves: [5, 21, 86, 529, 3498, 24425] },
  { departed: 1, leaves: [5, 19, 81, 512, 3338, 23817] },
])("離脱席 $departed の perft", ({ departed, leaves }) => {
  const initial = start().state;
  const state =
    departed === null ? initial : withdraw(fourReversi, initial, departed, "left", context).state;
  expect(leaves.map((_, index) => perft(state, index + 1))).toEqual(leaves);
});

const games = [
  {
    name: "1. 盤が埋まる・飛ばしなし",
    moves:
      "e7 f7 f6 d6 g5 b5 d2 b4 e3 f3 g7 g6 a3 e2 g3 c3 f2 d1 e1 h8 f5 b6 c1 c6 d7 c2 a5 b2 g8 f8 h6 h5 a4 h2 a7 f1 g4 a1 e8 a2 a6 h7 h3 b1 g2 a8 h4 c4 b3 d8 c7 b8 g1 h1 c8 b7",
    score: [12, 21, 13, 18],
    empty: 0,
    ranks: [4, 1, 3, 2],
    passed: {},
  },
  {
    name: "2. 1位が2人",
    moves:
      "g4 b5 h4 c3 f5 h3 c4 g5 d6 c2 b1 d7 b6 f7 f6 g7 h5 g6 h7 b2 f3 e7 c8 e3 f8 d2 c6 d8 h6 c7 a1 g8 b3 e8 a5 h8 b8 b4 e2 d1 a4 e1 h2 g2 a6 g3 f1 b7 g1 h1 a3 f2 c1 a8 a7 a2",
    score: [18, 12, 18, 16],
    empty: 0,
    ranks: [1, 4, 1, 3],
    passed: {},
  },
  {
    name: "3. 2席続けて飛ばす",
    moves:
      "c6 c4 c3 b4 b5 a5 f6 b7 c2 c1 g4 a4 b3 a2 b2 h4 b1 a1 e7 e8 a6 c7 c8 d1 d6 d2 a7 a8 b6 a3 f7 d7 e3 e2 e1 f5 g7 b8 h3 f8 g3 d8 g5 h8 h5 h6 f3 f2 h7 f1 g2 h1 h2 g8 g1 g6",
    score: [8, 36, 5, 15],
    empty: 0,
    ranks: [3, 1, 4, 2],
    passed: { 55: [3, 0] },
  },
  {
    name: "4. 2位が2人（1,2,2,4）",
    moves:
      "c4 f3 e3 f2 g3 c2 b4 e7 e1 b5 f6 e2 d1 b3 d2 g1 g2 f5 a4 a2 c3 g4 h4 a5 d6 f7 g6 g7 g5 h8 f8 c1 a6 d8 h1 a7 b2 c6 b1 a1 c7 a3 b7 d7 c8 b8 h3 h5 g8 h7 e8 h2 b6 f1 h6 a8",
    score: [25, 11, 14, 14],
    empty: 0,
    ranks: [1, 4, 2, 2],
    passed: { 55: [3] },
  },
  {
    name: "5. 空きを残して終わる",
    moves:
      "e7 f7 f5 d6 g7 c6 g4 g3 g6 d2 g5 h6 b4 h7 c3 h4 e1 b3 e3 f6 e2 h8 f3 d1 b6 a7 h5 c4 c1 f2 h3 g8 h2 h1 d8 f1 b2 f8 b5 a6 e8 a5 c2 g1 g2 a1 b7 a3 d7 a4 a8 b8 c7 b1 a2",
    score: [16, 33, 1, 13],
    empty: 1,
    ranks: [2, 1, 4, 3],
    passed: { 42: [2], 45: [2], 48: [2], 51: [2], 54: [2, 3] },
  },
  {
    name: "6. 3席続けて飛ばし同じ席が打つ",
    moves:
      "e7 f7 f6 c4 g7 e3 f8 d6 f5 e8 h8 f2 g4 g6 f3 c6 b4 g8 d7 g5 d8 f1 c8 h6 c7 b7 b3 g3 h3 c3 c2 g2 a8 e2 e1 a3 b5 h7 a5 c1 a4 b1 a6 d1 a7 b6 h2 g1 h5 h1 b2 h4 a2 d2 b8 a1",
    score: [14, 20, 14, 16],
    empty: 0,
    ranks: [3, 1, 3, 2],
    passed: { 54: [2], 55: [0, 1, 2] },
  },
  {
    name: "7. 番でない席が抜ける",
    moves:
      "g4 f3 h4 e3 f5 d2 d6 g3 b5 e2 c1 c6 c7 h5 h2 b7 x1 c2 b2 a5 f2 c4 f6 f1 g6 g2 a2 f7 f8 a7 c3 c8 g5 g8 a1 h3 b6 a6 h1 b3 h7 b8 a8 h8 h6 a3 a4 b1 d7 b4 d1 g1 e7 e8 d8 g7 e1",
    score: [23, 0, 21, 20],
    empty: 0,
    ranks: [1, 4, 2, 3],
    passed: { 56: [0] },
  },
  {
    name: "8. 番の席が2人抜けて2人で終局",
    moves:
      "g4 b5 b6 g3 g2 e3 b4 h4 d6 g5 f2 c4 g6 c6 e7 e2 c7 f3 h3 x3 e8 f6 d2 g7 f5 h2 d7 c2 d8 f1 x1 f7 c1 b2 a6 b3 a4 a7 f8 e1 a3 a2 c8 b8 b1 h6 b7 h5 d1 g8 a1 a5 h7 a8 g1 c3 h1 h8",
    score: [31, 0, 33, 0],
    empty: 0,
    ranks: [2, 3, 1, 4],
    passed: {},
  },
  {
    name: "9. 3人が抜ける",
    moves: "c4 d2 c3 b2 c2 x1 c1 d1 b1 x2 a1 a2 a3 e2 x3",
    score: [5, 2, 3, 10],
    empty: 44,
    ranks: [1, 4, 3, 2],
    passed: {},
  },
  {
    name: "10. 抜けて全滅禁止が外れ、飛ばされていた席が打てる",
    moves:
      "e7 f3 d2 c4 c3 f7 b4 g8 g7 f5 d6 a4 c7 d7 a5 e8 f8 b5 f6 g4 f2 b7 g6 h5 h4 d1 f1 e3 d8 g1 b6 c6 b2 e1 a3 g5 c8 a6 a7 h7 h8 b3 c2 c1 g3 a1 e2 a8 h6 h3 g2 a2 b1 b8 h1 x2 h2",
    score: [29, 14, 0, 21],
    empty: 0,
    ranks: [1, 3, 4, 2],
    passed: { 54: [2], 55: [0, 1], 56: [3] },
  },
  {
    name: "11. 抜けて全滅禁止が外れ、飛ばされていた席が打てる（別の例）",
    moves:
      "d6 c4 f5 c7 f6 c6 d2 f7 b5 a4 b6 a6 b4 e2 f2 f1 c2 d7 e3 a5 d8 c3 b2 a2 g5 f3 f8 e7 a1 g4 h3 g7 c1 g1 d1 a3 h8 g2 g6 h5 h2 b3 c8 h4 h7 g8 e8 b1 g3 h1 b7 e1 h6 b8 a8 x2 a7",
    score: [27, 12, 0, 25],
    empty: 0,
    ranks: [1, 3, 4, 2],
    passed: { 54: [2], 55: [0, 1], 56: [3] },
  },
] satisfies readonly {
  name: string;
  moves: string;
  score: readonly number[];
  empty: number;
  ranks: readonly number[];
  passed: Readonly<Partial<Record<number, readonly number[]>>>;
}[];

test.each(games)("$name", (game) => {
  const { moves, score, empty, ranks }: (typeof games)[number] = game;
  const passed: Readonly<Partial<Record<number, readonly number[]>>> = game.passed;
  const initial = start();
  let { state } = initial;
  const events = [...initial.events];
  const departed = new Set<number>();
  let turn = { seat: 0, number: 1 };
  let displayedPasses: readonly number[] = [];
  const operations = moves.split(" ");
  const outcome = ranks
    .map((rank, seat) => ({ seats: [seat], rank }))
    .toSorted((a, b) => a.rank - b.rank || a.seats[0] - b.seats[0]);
  for (const [index, operation] of operations.entries()) {
    expect(fourReversi.turns(state)).toEqual([turn]);
    const skipped = passed[index + 1] ?? [];
    const finished = index === operations.length - 1;
    const leaving = operation.startsWith("x") ? Number(operation[1]) : null;
    const step =
      leaving === null
        ? play(state, squareOf(operation))
        : withdraw(fourReversi, state, leaving, "left", context);
    if (leaving !== null) departed.add(leaving);

    expect(step.events[0]).toMatchObject(
      leaving === null
        ? { type: "placed", seat: turn.seat, square: squareOf(operation) }
        : { type: "withdrew", seat: leaving, reason: "left" },
    );
    const advances = leaving === null || leaving === turn.seat;
    if (advances) displayedPasses = skipped;
    expect(step.state.passed).toEqual(displayedPasses);
    const continuation = [];
    if (finished) {
      continuation.push({ type: "finished", outcome });
    } else if (advances) {
      const candidates = [1, 2, 3, 4]
        .map((offset) => (turn.seat + offset) % 4)
        .filter((seat) => !departed.has(seat));
      turn = { seat: candidates[skipped.length], number: turn.number + 1 };
      continuation.push(...skipped.map((seat) => ({ type: "passed", seat })), {
        type: "turnStarted",
        turn,
      });
    }
    expect(step.events.slice(1)).toEqual(continuation);
    state = step.state;
    expect(fourReversi.turns(state)).toEqual(finished ? [] : [turn]);
    expect(state.outcome).toEqual(finished ? outcome : null);
    events.push(...step.events);
    const record: MatchRecord<FourReversiTypes> = JSON.parse(
      JSON.stringify({ settings, seatCount: 4, events }),
    );
    expect(replay(fourReversi, record)).toEqual(state);
  }
  expect(seats.map((seat) => state.board.filter((owner) => owner === seat).length)).toEqual(score);
  expect(state.board.filter((owner) => owner === null)).toHaveLength(empty);
  expect(fourReversi.outcome(state)).toEqual(outcome);
});

test("全滅させる手は相手が離脱したあとに打てる", () => {
  const { state } = play(start().state, squareOf("c4"));
  const request = { seat: 1, turn: 2, action: { square: squareOf("b5") } };
  const original = JSON.stringify(state);
  expect(legalMoves(state, 1)).not.toContain(request.action.square);
  expect(act(fourReversi, state, request, context)).toEqual({
    ok: false,
    reason: "eliminates_player",
  });
  expect(JSON.stringify(state)).toBe(original);

  const step = withdraw(fourReversi, state, 2, "left", context);
  expect(step.events).toEqual([{ type: "withdrew", seat: 2, reason: "left" }]);
  expect(step.state.board).toEqual(state.board);
  expect(step.state.turn).toEqual({ seat: 1, number: 2 });
  expect(legalMoves(step.state, 1)).toContain(request.action.square);
  expect(legalMoves(step.state, 2)).toEqual([]);
  expect(play(step.state, request.action.square).state.board).not.toContain(2);
});

test.each([
  { seat: 0, turn: 1, square: 19, reason: "illegal_move" },
  { seat: 0, turn: 1, square: 0, reason: "illegal_move" },
  { seat: 0, turn: 1, square: -1, reason: "illegal_move" },
  { seat: 0, turn: 1, square: 64, reason: "illegal_move" },
  { seat: 0, turn: 1, square: 26.5, reason: "invalid_action" },
  { seat: 0, turn: 1, square: "26", reason: "invalid_action" },
  { seat: 1, turn: 1, square: 26, reason: "not_your_turn" },
  { seat: 0, turn: 0, square: 26, reason: "not_your_turn" },
])("席 $seat、番 $turn、マス $square を $reason で断る", ({ seat, turn, square, reason }) => {
  const { state } = start();
  const original = JSON.stringify(state);
  expect(act(fourReversi, state, { seat, turn, action: { square } }, context)).toEqual({
    ok: false,
    reason,
  });
  expect(JSON.stringify(state)).toBe(original);
});

test("二重の離脱は無視し、番でない最後の対戦相手が抜けると終局する", () => {
  const first = withdraw(fourReversi, start().state, 0, "resigned", context);
  expect(first.events).toEqual([
    { type: "withdrew", seat: 0, reason: "resigned" },
    { type: "turnStarted", turn: { seat: 1, number: 2 } },
  ]);
  expect(withdraw(fourReversi, first.state, 0, "left", context)).toEqual({
    events: [],
    state: first.state,
  });
  const second = withdraw(fourReversi, first.state, 3, "disconnected", context);
  expect(second.state.turn).toEqual(first.state.turn);
  const third = withdraw(fourReversi, second.state, 2, "left", context);
  const outcome = [
    { seats: [1], rank: 1 },
    { seats: [2], rank: 2 },
    { seats: [3], rank: 3 },
    { seats: [0], rank: 4 },
  ];
  expect(third.events).toEqual([
    { type: "withdrew", seat: 2, reason: "left" },
    { type: "finished", outcome },
  ]);
  expect(third.state.withdrawn).toEqual([
    { seat: 0, reason: "resigned" },
    { seat: 3, reason: "disconnected" },
    { seat: 2, reason: "left" },
  ]);
  expect(third.state.board).toEqual(first.state.board);
  expect(third.state.turn).toBeNull();
});

test("置けない手とその反転を記録どおりに再生する", () => {
  const record: MatchRecord<FourReversiTypes> = JSON.parse(`{
    "settings": {},
    "seatCount": 4,
    "events": [
      {"type":"turnStarted","turn":{"seat":0,"number":1}},
      {"type":"placed","seat":0,"square":0,"flipped":[27,34]},
      {"type":"turnStarted","turn":{"seat":1,"number":2}}
    ]
  }`);
  expect(legalMoves(start().state, 0)).not.toContain(0);
  const expected = start().state.board.slice();
  expected[0] = expected[27] = expected[34] = 0;
  expect(replay(fourReversi, record)).toEqual({
    board: expected,
    turn: { seat: 1, number: 2 },
    lastMove: { seat: 0, square: 0, flipped: [27, 34] },
    passed: [],
    withdrawn: [],
    outcome: null,
  });
});

test("未知の出来事は例外になる", () => {
  expect(() => fourReversi.apply(start().state, JSON.parse('{"type":"unknown"}'))).toThrow(
    "未知の四人リバーシの出来事",
  );
});

const clocked = withClock(fourReversi);
const registry = { fourReversi: clocked } satisfies Record<string, Game>;
const timedSettings = {
  game: settings,
  clock: { type: "increment", mainMs: 60_000, incrementMs: 500 },
} as const;

test.each([6, 8])("持ち時間つき棋譜 %i", (gameNumber) => {
  const { moves, ranks } = games[gameNumber - 1];
  const initial = startMatch(registry.fourReversi, timedSettings, 4, context);
  function applyScene(
    state: Clocked<FourReversiTypes>["state"],
    event: Clocked<FourReversiTypes>["event"],
  ) {
    const scene = clocked.apply(state, event);
    const turns = clocked.turns(scene);
    expect(turns.length).toBeLessThanOrEqual(1);
    const seat = turns[0]?.seat ?? null;
    expect(scene.clock.running?.seat ?? null).toBe(seat);
    expect(scene.game.withdrawn.map((entry) => entry.seat)).not.toContain(seat);
    const untouched = event.event.type === "passed" ? [event.event.seat] : [];
    expect(untouched.map((passed) => scene.clock.remainingMs[passed])).toEqual(
      untouched.map((passed) => state.clock.remainingMs[passed]),
    );
    return scene;
  }
  let state = initial.events.reduce(applyScene, clocked.initialState(timedSettings, 4));
  expect(state).toEqual(initial.state);
  const events = [...initial.events];
  for (const [index, operation] of moves.split(" ").entries()) {
    const at = { ...context, now: (index + 1) * 1000 };
    const [{ seat, number }] = clocked.turns(state);
    const step = operation.startsWith("x")
      ? withdraw(clocked, state, Number(operation[1]), "left", at)
      : act(clocked, state, { seat, turn: number, action: { square: squareOf(operation) } }, at);
    if (!("events" in step)) throw new Error(step.reason);
    const next = step.events.reduce(applyScene, state);
    const skipped = step.events.flatMap(({ event }) =>
      event.type === "passed" && event.seat !== seat ? [event.seat] : [],
    );
    expect(skipped.map((passed) => next.clock.remainingMs[passed])).toEqual(
      skipped.map((passed) => state.clock.remainingMs[passed]),
    );
    expect(next).toEqual(step.state);
    state = next;
    events.push(...step.events);
  }
  const record: MatchRecord<Clocked<FourReversiTypes>> = JSON.parse(
    JSON.stringify({ settings: timedSettings, seatCount: 4, events }),
  );
  expect(replay(clocked, record)).toEqual(state);
  expect(state.clock.running).toBeNull();
  expect(clocked.outcome(state)).toEqual(
    ranks
      .map((rank, seat) => ({ seats: [seat], rank }))
      .toSorted((a, b) => a.rank - b.rank || a.seats[0] - b.seats[0]),
  );
});

test("時間切れが離脱順に順位を決め、次の番の時計が動く", () => {
  const initial = startMatch(clocked, timedSettings, 4, context);
  let { state } = initial;
  for (const seat of [0, 1, 2]) {
    const now = clocked.deadline(state);
    if (now === null) throw new Error("期限がありません");
    const step = expire(clocked, state, { ...context, now });
    expect(step.events[0].event).toEqual({ type: "withdrew", seat, reason: "timeout" });
    state = step.state;
    expect(state.clock.remainingMs[seat]).toBe(0);
    expect(state.game.outcome === null).toBe(seat < 2);
    expect(state.clock.running).toEqual(
      seat < 2 ? { seat: seat + 1, deadline: now + timedSettings.clock.mainMs } : null,
    );
  }
  expect(state.game.withdrawn).toEqual([0, 1, 2].map((seat) => ({ seat, reason: "timeout" })));
  expect(state.game.outcome).toEqual([
    { seats: [3], rank: 1 },
    { seats: [2], rank: 2 },
    { seats: [1], rank: 3 },
    { seats: [0], rank: 4 },
  ]);
  expect(state.clock.running).toBeNull();
});

test("番でない席の離脱では現在の時計を精算しない", () => {
  const { state } = startMatch(clocked, timedSettings, 4, context);
  const step = withdraw(clocked, state, 2, "disconnected", { ...context, now: 1000 });
  expect(step.events).toEqual([
    { type: "game", event: { type: "withdrew", seat: 2, reason: "disconnected" }, clock: null },
  ]);
  expect(step.state.clock).toBe(state.clock);
  expect(clocked.deadline(step.state)).toBe(clocked.deadline(state));
});
