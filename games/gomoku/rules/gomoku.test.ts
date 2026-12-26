import { withClock } from "@tetraboard/clock";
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
import { gomoku, type Event, type GomokuTypes, type State } from "./index.ts";

const context = { now: 0, random: () => 0 };
const settings = {};
const blackWins = [
  { seats: [0], rank: 1 },
  { seats: [1], rank: 2 },
];
const whiteWins = [
  { seats: [1], rank: 1 },
  { seats: [0], rank: 2 },
];

function squareOf(coordinate: string) {
  return (Number(coordinate.slice(1)) - 1) * 15 + coordinate.charCodeAt(0) - 97;
}

function play(moves: string) {
  const start = startMatch(gomoku, settings, 2, context);
  let state = start.state;
  const events = [...start.events];
  for (const [index, coordinate] of moves.split(" ").entries()) {
    const seat = index % 2;
    const number = index + 1;
    expect(gomoku.turns(state)).toEqual([{ seat, number }]);
    const step = act(
      gomoku,
      state,
      { seat, turn: number, action: { square: squareOf(coordinate) } },
      context,
    );
    if (!step.ok) throw new Error(`${number} ${coordinate}: ${step.reason}`);
    events.push(...step.events);
    state = step.state;
  }
  return { state, events };
}

function position(black: string, white: string, seat: number): State {
  const events: Event[] = [];
  for (const [owner, coordinates] of [black, white].entries()) {
    for (const coordinate of coordinates.split(" ").filter(Boolean)) {
      events.push({ type: "placed", seat: owner, square: squareOf(coordinate), lines: [] });
    }
  }
  events.push({ type: "turnStarted", turn: { seat, number: 42 } });
  return replay(gomoku, { settings, seatCount: 2, events });
}

const drawMoves =
  "a14 n2 l7 c4 d4 m4 n6 m14 i11 a5 n8 j8 b15 k11 o3 i14 h1 m13 g5 c10 m10 g1 f6 d9 g4 a8 c9 f15 k13 e8 h3 j15 n9 h9 h5 f11 m2 l14 k6 d14 e11 o9 h13 c7 b7 l6 e6 d13 i2 c12 c14 i8 c5 l9 l13 a7 d7 i6 b13 i15 b4 k12 b12 n7 i1 j14 i7 m15 m11 n3 b11 d2 i12 c6 e4 h10 k7 c3 k2 c15 m9 i10 e15 e13 l4 a3 d15 g14 o7 f4 f14 a1 b10 g13 d3 l1 g9 j10 n11 k10 o15 h11 g6 n14 j9 n1 b3 f10 k5 d1 h12 j2 h8 c1 g8 n15 e2 b2 d12 h2 a2 k4 e9 i5 a11 j1 n13 h15 f9 l5 f1 l2 a10 a13 c8 o2 o4 i13 a4 m1 f2 n10 c11 f13 e12 h14 j11 a12 o6 k9 c2 m6 c13 m8 o8 f12 j3 d10 f7 d6 i9 l3 k15 j13 g11 g12 k14 h7 e7 k3 n4 o11 h4 b5 o1 e3 j7 l8 n12 l15 k8 m3 n5 b1 g3 a9 a15 f3 e5 m7 m5 d11 j12 o13 e14 j6 k1 d5 b8 o14 e10 o5 o12 d8 g15 b14 f8 b6 l11 i3 j5 f5 h6 b9 l10 i4 a6 g2 j4 m12 l12 o10 e1 g7 g10";
const blockedMoves =
  "e12 a3 l11 n8 m14 j10 n14 i4 a5 n6 a13 g14 b4 h3 m9 j1 a8 i12 g15 o6 j13 o4 f14 l1 j5 i7 g3 l10 l8 e11 h12 h15 a4 i9 c12 i14 h9 i11 d2 k3 a9 d7 j11 i13 f11 e5 f8 c15 j14 g9 h5 a2 g10 g12 c10 o12 a7 o3 k6 b12 n5 m2 c3 g11 c4 l5 n4 i8 m1 i3 n3 f6 o7 f13 l12 o11 e8 b11 k10 n10 n11 k7 e6 f1 i15 l3 d1 d3 e3 e13 g6 k8 f2 l7 o2 n12 c5 g13 f9 b5 k9 a1 e15 n2 g2 a10 b14 i1 a11 b2 h14 n9 d12 j7 m12 k2 f4 j9 a14 k4 j3 d6 i2 m13 o5 b1 o9 f12 h8 d15 f5 c8 m15 b15 e4 g1 l15 h11 c11 k11 a15 g7 c7 l6 k15 e2 f15 l9 b7 a12 h7 m3 m6 o13 l13 o14 l4 c9 e7 d9 h1 b9 n7 j12 c14 c2 d8 f7 f3 c6 m10 g4 j4 o1 k12 l14 o15 k14 o8 e1 j6 j15 b10 g8 h10 k13 h4 c1 l2 d11 e14 i5 h2 n13 g5 j2 b13 j8 b8 h6 m5 m8 k5 d5 m11 f10 o10 m4 i6 n15 h13 c13 n1 b3 b6 k1 d10 e9 m7 e10";

test("空の15×15盤で黒が先手を打つ", () => {
  const { state } = startMatch(gomoku, settings, 2, context);

  expect(gomoku.view(state, "spectator")).toEqual({
    board: Array<null>(225).fill(null),
    turn: { seat: 0, number: 1 },
    lastMove: null,
    withdrawn: null,
    outcome: null,
  });
  expect(gomoku.seatCounts(settings)).toEqual([2]);
  expect(gomoku.deadline(state)).toBeNull();
});

test("設定の余分な項目を捨てる", () => {
  expect(gomoku.parseSettings({ extra: true })).toEqual({});
});

test.each([null, undefined, 1, "settings", true])("不正な設定 %s を断る", (input) => {
  expect(gomoku.parseSettings(input)).toBeNull();
});

test("黒の五連で黒が勝つ", () => {
  const { state } = play("f8 a1 g8 b1 h8 c1 i8 d1 j8");

  expect(state.outcome).toEqual(blackWins);
  expect(state.lastMove?.lines).toEqual([[110, 111, 112, 113, 114]]);
});

test("白の長連で白が勝つ", () => {
  const { state } = play("h8 a1 j12 b1 l4 c1 d12 e1 h14 f1 n6 d1");

  expect(state.outcome).toEqual(whiteWins);
  expect(state.lastMove?.lines).toEqual([[0, 1, 2, 3, 4, 5]]);
});

test("白が三三に打っても黒に番が回る", () => {
  const { state } = play("a1 g8 o1 i8 a15 h7 o15 h9 a8 h8");

  expect(state.lastMove).toEqual({ seat: 1, square: 112, lines: [] });
  expect(gomoku.turns(state)).toEqual([{ seat: 0, number: 11 }]);
});

test("黒の三三を断り、同じ番で別の空点を受け付ける", () => {
  const { state } = play("f8 a1 g8 c1 h9 a3 h10 c3");
  const previous = structuredClone(state);
  const request = { seat: 0, turn: 9, action: { square: 112 } };

  expect(act(gomoku, state, request, context)).toEqual({ ok: false, reason: "forbidden_move" });
  expect(state).toEqual(previous);
  expect(act(gomoku, state, { ...request, action: { square: 224 } }, context)).toMatchObject({
    ok: true,
    state: { turn: { seat: 1, number: 10 }, lastMove: { square: 224 } },
  });
});

test.each([
  [
    "2方向の五連を両方記録する",
    "f8 g8 i8 j8 h6 h7 h9 h10",
    "",
    [
      [110, 111, 112, 113, 114],
      [82, 97, 112, 127, 142],
    ],
  ],
  [
    "黒の五連と長連が同時なら五連だけ記録する",
    "d8 e8 f8 g8 i8 h4 h5 h6 h7",
    "",
    [[52, 67, 82, 97, 112]],
  ],
  ["両端を相手がふさいでも五連で勝つ", "f8 g8 i8 j8", "e8 k8", [[110, 111, 112, 113, 114]]],
] as const)("%s", (_name, black, white, lines) => {
  const state = position(black, white, 0);

  const step = act(gomoku, state, { seat: 0, turn: 42, action: { square: 112 } }, context);

  if (!step.ok) throw new Error(step.reason);
  expect(step.state.outcome).toEqual(blackWins);
  expect(step.state.lastMove?.lines).toEqual(lines);
});

test.each([
  {
    name: "P1 盤が埋まって引き分け",
    moves: drawMoves,
    outcome: [
      { seats: [0], rank: 1 },
      { seats: [1], rank: 1 },
    ],
    empty: [],
  },
  {
    name: "P2 黒の打てる点がなくなって白が勝つ",
    moves: blockedMoves,
    outcome: whiteWins,
    empty: [48, 75, 143, 183, 198],
  },
])("$name の棋譜を終局まで進めて再生できる", ({ moves, outcome, empty }) => {
  const { state, events } = play(moves);

  expect(gomoku.turns(state)).toEqual([]);
  expect(state.outcome).toEqual(outcome);
  expect(state.board.flatMap((stone, square) => (stone === null ? [square] : []))).toEqual(empty);
  expect(state.withdrawn).toBeNull();
  expect(state.lastMove?.lines).toEqual([]);
  const record: MatchRecord<GomokuTypes> = JSON.parse(
    JSON.stringify({ settings, seatCount: 2, events }),
  );
  expect(replay(gomoku, record)).toEqual(state);
});

test("黒の打てる点がなくても、白の番なら続く", () => {
  const { events } = play(blockedMoves);
  const placed = events.filter(
    (event) => event.type === "placed" && event.square !== squareOf("m7"),
  );
  const state = replay(gomoku, {
    settings,
    seatCount: 2,
    events: [...placed, { type: "turnStarted", turn: { seat: 0, number: 42 } }],
  });

  const step = act(
    gomoku,
    state,
    { seat: 0, turn: 42, action: { square: squareOf("m7") } },
    context,
  );

  expect(step).toMatchObject({ ok: true, state: { turn: { seat: 1, number: 43 }, outcome: null } });
});

test("最後の空点で五連ができれば勝つ", () => {
  const events: Event[] = Array.from({ length: 224 }, (_, index) => {
    const square = index + 1;
    const col = square % 15;
    const row = Math.floor(square / 15);
    const seat = square <= 4 || (col + 2 * row) % 4 >= 2 ? 1 : 0;
    return { type: "placed", seat, square, lines: [] };
  });
  events.push({ type: "turnStarted", turn: { seat: 1, number: 225 } });
  const state = replay(gomoku, { settings, seatCount: 2, events });

  const step = act(gomoku, state, { seat: 1, turn: 225, action: { square: 0 } }, context);

  expect(step).toMatchObject({
    ok: true,
    state: { outcome: whiteWins, lastMove: { lines: [[0, 1, 2, 3, 4]] } },
  });
});

test.each([
  [1, 2, 0, "illegal_move"],
  [1, 2, -1, "illegal_move"],
  [1, 2, 225, "illegal_move"],
  [1, 2, 1.5, "invalid_action"],
  [1, 2, "1", "invalid_action"],
  [0, 2, 1, "not_your_turn"],
  [1, 1, 1, "not_your_turn"],
] as const)("席%s・番%s・マス%sの不正な着手を断る", (seat, turn, square, reason) => {
  const { state } = play("a1");

  expect(act(gomoku, state, { seat, turn, action: { square } }, context)).toEqual({
    ok: false,
    reason,
  });
});

test.each([
  [0, "resigned", whiteWins],
  [0, "left", whiteWins],
  [0, "disconnected", whiteWins],
  [1, "resigned", blackWins],
  [1, "left", blackWins],
  [1, "disconnected", blackWins],
] as const)("席%sが離脱（%s）すると相手が勝ち、石が残る", (seat, reason, outcome) => {
  const { state } = play("a1 b1");

  const step = withdraw(gomoku, state, seat, reason, context);

  expect(step.state.outcome).toEqual(outcome);
  expect(step.state.withdrawn).toEqual({ seat, reason });
  expect(step.state.board).toEqual(state.board);
  expect(withdraw(gomoku, step.state, seat, reason, context)).toEqual({
    state: step.state,
    events: [],
  });
});

test("再生は禁じ手でも記録どおりに石と勝ちの並びを適用する", () => {
  const { events } = play("f8 a1 g8 c1 h9 a3 h10 c3");
  const outcome = whiteWins;
  const lines = [[110, 111, 112]];
  const state = replay(gomoku, {
    settings,
    seatCount: 2,
    events: [
      ...events,
      { type: "placed", seat: 0, square: 112, lines },
      { type: "finished", outcome },
    ],
  });

  expect(state.board[112]).toBe(0);
  expect(state.lastMove).toEqual({ seat: 0, square: 112, lines });
  expect(state.outcome).toEqual(outcome);
  expect(state.turn).toBeNull();
});

test("知らない出来事を含む記録は再生できない", () => {
  const event = { type: "unknown" } as unknown as Event;

  expect(() => replay(gomoku, { settings, seatCount: 2, events: [event] })).toThrow(
    "未知の五目並べの出来事です",
  );
});

const registry = { gomoku: withClock(gomoku) } satisfies Record<string, Game>;
const timedSettings = {
  clock: { type: "increment", mainMs: 60_000, incrementMs: 0 },
  game: settings,
} as const;

test("時間切れで相手が勝ち、離脱理由が残る", () => {
  const game = registry.gomoku;
  const { state } = startMatch(game, timedSettings, 2, context);

  const step = expire(game, state, { ...context, now: 60_000 });

  expect(game.outcome(step.state)).toEqual(whiteWins);
  expect(game.view(step.state, "spectator").game.withdrawn).toEqual({ seat: 0, reason: "timeout" });
  expect(game.deadline(step.state)).toBeNull();
});

test("禁じ手を断っても黒の期限は延びない", () => {
  const game = registry.gomoku;
  let { state } = startMatch(game, timedSettings, 2, context);
  for (const [index, coordinate] of "f8 a1 g8 c1 h9 a3 h10 c3".split(" ").entries()) {
    const step = act(
      game,
      state,
      { seat: index % 2, turn: index + 1, action: { square: squareOf(coordinate) } },
      { ...context, now: (index + 1) * 1000 },
    );
    if (!step.ok) throw new Error(step.reason);
    state = step.state;
  }

  const step = act(
    game,
    state,
    { seat: 0, turn: 9, action: { square: 112 } },
    { ...context, now: 9000 },
  );

  expect(step).toEqual({ ok: false, reason: "forbidden_move" });
  expect(game.deadline(state)).toBe(64_000);
});
