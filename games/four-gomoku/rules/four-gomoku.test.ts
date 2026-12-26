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
import { fourGomoku, type Event, type FourGomokuTypes, type State } from "./index.ts";

const settings = {};
const context = { now: 0, random: () => 0 };
const opening = "a1 a3 a5 a7 b1 b3 b5 b7 c1 c3 c5 c7 d1 d3 d5 d7 e1";

function squareOf(coordinate: string) {
  return (Number(coordinate.slice(1)) - 1) * 15 + coordinate.charCodeAt(0) - 97;
}

function play(moves: string) {
  const start = startMatch(fourGomoku, settings, 4, context);
  const events = [...start.events];
  const turns = [];
  let state = start.state;
  for (const coordinate of moves.split(" ")) {
    const [turn] = fourGomoku.turns(state);
    if (turn === undefined) throw new Error(`終局後の操作: ${coordinate}`);
    turns.push(turn);
    const step = coordinate.startsWith("x")
      ? withdraw(fourGomoku, state, Number(coordinate.slice(1)), "resigned", context)
      : act(
          fourGomoku,
          state,
          { seat: turn.seat, turn: turn.number, action: { square: squareOf(coordinate) } },
          context,
        );
    if ("reason" in step) throw new Error(`${coordinate}: ${step.reason}`);
    events.push(...step.events);
    state = step.state;
  }
  return { state, events, turns };
}

function position(events: readonly Event[], seat = 0): State {
  return replay(fourGomoku, {
    settings,
    seatCount: 4,
    events: [...events, { type: "turnStarted", turn: { seat, number: 42 } }],
  });
}

test("空の15×15盤で黒が先手を打つ", () => {
  const { state } = startMatch(fourGomoku, settings, 4, context);

  expect(fourGomoku.view(state, "spectator")).toEqual({
    board: Array<null>(225).fill(null),
    turn: { seat: 0, number: 1 },
    lastMove: null,
    completed: [],
    withdrawn: [],
    outcome: null,
  });
  expect(fourGomoku.seatCounts(settings)).toEqual([4]);
  expect(fourGomoku.deadline(state)).toBeNull();
});

test("設定の余分な項目を捨てる", () => {
  expect(fourGomoku.parseSettings({ team: true })).toEqual({});
});

test.each([null, undefined, 1, "settings", true])("不正な設定 %s を断る", (input) => {
  expect(fourGomoku.parseSettings(input)).toBeNull();
});

const openingSeats = [0, 1, 2, 3, 0, 1, 2, 3, 0, 1, 2, 3, 0, 1, 2, 3, 0];
test.each([
  {
    name: "3人が順に完成",
    moves: `${opening} e3 e5`,
    seats: [...openingSeats, 1, 2],
    numbers: [18, 19],
    outcome: [
      { seats: [0], rank: 1 },
      { seats: [1], rank: 2 },
      { seats: [2], rank: 3 },
      { seats: [3], rank: 4 },
    ],
  },
  {
    name: "完成後に番でない席が抜け、もう1人が完成",
    moves: `${opening} x2 e3`,
    seats: [...openingSeats, 1, 1],
    numbers: [18, 18],
    outcome: [
      { seats: [0], rank: 1 },
      { seats: [1], rank: 2 },
      { seats: [3], rank: 3 },
      { seats: [2], rank: 4 },
    ],
  },
  {
    name: "完成後に番の席と番でない席が抜ける",
    moves: `${opening} x1 x3`,
    seats: [...openingSeats, 1, 2],
    numbers: [18, 19],
    outcome: [
      { seats: [0], rank: 1 },
      { seats: [2], rank: 2 },
      { seats: [3], rank: 3 },
      { seats: [1], rank: 4 },
    ],
  },
  {
    name: "完成者なしで3人が抜ける",
    moves: "h8 x3 x1 x2",
    seats: [0, 1, 1, 2],
    numbers: [1, 2, 2, 3],
    outcome: [
      { seats: [0], rank: 1 },
      { seats: [2], rank: 2 },
      { seats: [1], rank: 3 },
      { seats: [3], rank: 4 },
    ],
  },
])("$name ときの番と順位", ({ moves, seats, numbers, outcome }) => {
  const game = play(moves);

  expect(game.turns.map(({ seat }) => seat)).toEqual(seats);
  const expectedNumbers = moves.startsWith(opening)
    ? [...Array.from({ length: 17 }, (_, index) => index + 1), ...numbers]
    : numbers;
  expect(game.turns.map(({ number }) => number)).toEqual(expectedNumbers);
  expect(game.state.outcome).toEqual(outcome);
  expect(fourGomoku.turns(game.state)).toEqual([]);
});

test.each([
  ["", 1, 18],
  [" e3 h12", 3, 20],
  [" e3 h12 o15", 2, 21],
] as const)("完成済みの席を飛ばす（続きの手 %s）", (suffix, seat, number) => {
  const { state } = play(opening + suffix);

  expect(fourGomoku.turns(state)).toEqual([{ seat, number }]);
});

test("完成した席が抜けても番と順位は変わらない", () => {
  const { state } = play(opening);

  expect(withdraw(fourGomoku, state, 0, "disconnected", context)).toEqual({ state, events: [] });
});

test("同じ色だけで6つ並べたらすべてを完成の並びに含める", () => {
  const { state } = play("a1 o1 o3 o5 b1 o7 o9 o11 c1 o13 o15 m1 e1 m3 m5 m7 f1 m9 m11 m13 d1");

  expect(state.completed).toEqual([{ seat: 0, lines: [[0, 1, 2, 3, 4, 5]] }]);
  expect(state.outcome).toBeNull();
});

test("別の色の石を挟むと完成しない", () => {
  const { state } = play("a1 c1 o3 o5 b1 o7 o9 o11 d1 o13 o15 m1 e1");

  expect(state.completed).toEqual([]);
});

test("2方向に五連を作ると両方の並びを一つの完成として記録する", () => {
  const state = position(
    [110, 111, 113, 114, 82, 97, 127, 142].map((square) => ({
      type: "placed",
      seat: 0,
      square,
      lines: [],
    })),
  );

  const step = act(fourGomoku, state, { seat: 0, turn: 42, action: { square: 112 } }, context);

  expect(step).toMatchObject({
    ok: true,
    state: {
      completed: [
        {
          seat: 0,
          lines: [
            [110, 111, 112, 113, 114],
            [82, 97, 112, 127, 142],
          ],
        },
      ],
      turn: { seat: 1, number: 43 },
    },
  });
});

test.each([0, 1, 2, 3])("席%sは三三の点に打てる", (seat) => {
  const state = position(
    [110, 111, 127, 142].map((square) => ({ type: "placed", seat, square, lines: [] })),
    seat,
  );

  const step = act(fourGomoku, state, { seat, turn: 42, action: { square: 112 } }, context);

  expect(step).toMatchObject({
    ok: true,
    state: { lastMove: { seat, square: 112 }, completed: [], outcome: null },
  });
});

const q1 =
  "n2 h4 f10 n9 c10 o11 h10 m11 n8 h13 b2 a3 a15 d1 o12 k2 o2 f6 g14 a7 a10 f11 k1 o7 a11 k15 e4 e13 k4 e12 g5 g15 j9 o10 c15 c12 m12 i3 b5 n1 f4 k14 g11 a9 e7 l5 b7 o14 m7 c4 k9 k11 g4 f15 k12 l11 l8 h3 o3 m1 j4 d12 e2 e10 m9 o15 h1 d3 g1 j14 h6 o8 l9 e14 n15 i4 n7 l10 m13 a5 l7 m14 h11 k6 k8 a1 b4 b8 k3 n3 j6 d6 j5 l12 n12 k5 o6 j15 n5 g6 h9 l2 i1 a14 k13 b15 g12 i11 g9 h15 d4 j13 o4 m2 a6 i7 g7 i2 f2 d15 h14 i10 m15 b12 j7 l3 o9 c7 m3 b13 i8 i12 e1 f1 j12 f8 c2 f3 l1 i13 e15 b3 d7 f5 d2 h12 d11 e9 m8 b6 f12 x2 d13 e5 n4 n6 l15 c9 h2 g10 a13 f7 c1 c14 l4 g2 j11 i9 a4 m6 b9 c11 a12 c3 c13 f13 b11 a8 o13 o5 n13 c5 i15 g3 c8 b1 l13 h7 n10 h5 d14 l14 m4 j10 n14 j1 h8 f9 j2 i6 k7 b14 d10 e6 i5 m5 d5 m10 c6 l6 d8 e8 k10 e11 b10 g8 a2 j3 e3 i14 g13 d9 f14 n11 o1 j8";

const q2 =
  "g13 l15 l9 c3 f13 h7 e4 j6 f2 m14 b8 d12 i7 f4 c5 k11 d5 k4 b14 m11 c11 a14 o8 e13 h1 a13 f14 f15 k8 a15 b12 h10 j2 a12 c4 m7 b2 l6 h11 k3 n6 d4 n7 f5 j15 n13 a4 j14 h14 j7 b1 g9 g14 e8 g4 c8 c6 f1 o7 m9 o2 b5 o3 d1 b6 j1 m3 e12 k9 i10 l7 e3 m12 m8 g3 n8 l11 f11 o13 a11 i4 e9 m15 n15 h5 b15 c7 g12 e10 i8 o6 g6 m13 d8 a10 a2 c13 i3 g10 d14 l2 k2 e5 e14 j11 a7 m4 i13 n3 e2 g5 g15 k7 k13 d3 j13 n4 m1 i5 j4 i6 e6 l3 l10 a3 n12 i1 f9 b4 n1 a8 c9 i11 i14 b9 e1 d13 o1 h9 h8 h15 j10 j9 n5 o5 n2 h2 d10 d6 c12 e11 k6 c15 l5 a9 c2 h13 i12 o10 g8 b3 g11 h6 n10 c1 m10 n14 c10 i9 l14 o4 m2 a1 i2 c14 k12 f3 e15 b10 o9 b13 d9 a5 l12 l1 f10 g7 k10 d7 i15 k15 b11 f12 g1 d2 e7 k5 f6 d15 h3 j5 f7 k1 h4 o12 b7 j12 m6 a6 l13 l4 o15 d11 l8 n11 j3 k14 j8 h12 f8 m5 n9 o14 g2 o11";

test.each([
  {
    name: "Q1 完成と離脱のあとに盤が埋まる",
    moves: q1,
    completed: [0],
    withdrawn: [{ seat: 2, reason: "resigned" }],
    outcome: [
      { seats: [0], rank: 1 },
      { seats: [1], rank: 2 },
      { seats: [3], rank: 2 },
      { seats: [2], rank: 4 },
    ],
  },
  {
    name: "Q2 完成者なしで盤が埋まる",
    moves: q2,
    completed: [],
    withdrawn: [],
    outcome: [
      { seats: [0], rank: 1 },
      { seats: [1], rank: 1 },
      { seats: [2], rank: 1 },
      { seats: [3], rank: 1 },
    ],
  },
])("$name まで進めて再生できる", ({ moves, completed, withdrawn, outcome }) => {
  const { state, events } = play(moves);

  expect(state.board).not.toContain(null);
  expect(state.completed.map(({ seat }) => seat)).toEqual(completed);
  expect(state.withdrawn).toEqual(withdrawn);
  expect(state.outcome).toEqual(outcome);
  expect(fourGomoku.turns(state)).toEqual([]);
  const record: MatchRecord<FourGomokuTypes> = JSON.parse(
    JSON.stringify({ settings, seatCount: 4, events }),
  );
  expect(replay(fourGomoku, record)).toEqual(state);
});

test("最後の空点で完成した席が1位、残りの席が同率2位になる", () => {
  const state = position(
    Array.from({ length: 224 }, (_, index): Event => {
      const square = index + 1;
      const seat = square <= 4 ? 0 : ((square % 15) + 2 * Math.floor(square / 15)) % 4;
      return { type: "placed", seat, square, lines: [] };
    }),
  );

  const step = act(fourGomoku, state, { seat: 0, turn: 42, action: { square: 0 } }, context);

  expect(step).toMatchObject({
    ok: true,
    state: {
      completed: [{ seat: 0, lines: [[0, 1, 2, 3, 4]] }],
      outcome: [
        { seats: [0], rank: 1 },
        { seats: [1], rank: 2 },
        { seats: [2], rank: 2 },
        { seats: [3], rank: 2 },
      ],
      turn: null,
    },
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

  expect(act(fourGomoku, state, { seat, turn, action: { square } }, context)).toEqual({
    ok: false,
    reason,
  });
});

test("離脱した席の石を残し、理由を抜けた順に記録する", () => {
  const { state } = play("a1 a3 a5 a7");
  const first = withdraw(fourGomoku, state, 2, "left", context);
  const second = withdraw(fourGomoku, first.state, 3, "disconnected", context);

  const third = withdraw(fourGomoku, second.state, 0, "resigned", context);

  expect(third.state.withdrawn).toEqual([
    { seat: 2, reason: "left" },
    { seat: 3, reason: "disconnected" },
    { seat: 0, reason: "resigned" },
  ]);
  expect(third.state.board).toEqual(state.board);
});

test("抜けた席が再び離脱しても出来事を返さない", () => {
  const { state } = play("h8 x3");

  expect(withdraw(fourGomoku, state, 3, "disconnected", context)).toEqual({ state, events: [] });
});

test("再生は同じ点への着手と完成の並びを記録どおりに適用する", () => {
  const outcome = [
    { seats: [3], rank: 1 },
    { seats: [0], rank: 2 },
    { seats: [1], rank: 2 },
    { seats: [2], rank: 2 },
  ];
  const state = replay(fourGomoku, {
    settings,
    seatCount: 4,
    events: [
      { type: "placed", seat: 0, square: 0, lines: [] },
      { type: "placed", seat: 3, square: 0, lines: [[0, 1]] },
      { type: "finished", outcome },
    ],
  });

  expect(state.board[0]).toBe(3);
  expect(state.lastMove).toEqual({ seat: 3, square: 0 });
  expect(state.completed).toEqual([{ seat: 3, lines: [[0, 1]] }]);
  expect(state.outcome).toEqual(outcome);
});

test("着手の出来事を適用すると次の番が始まるまで番がなくなる", () => {
  const { state } = startMatch(fourGomoku, settings, 4, context);

  const next = fourGomoku.apply(state, { type: "placed", seat: 0, square: 0, lines: [] });

  expect(fourGomoku.turns(next)).toEqual([]);
});

test("番の席が抜けた出来事を適用すると次の番が始まるまで番がなくなる", () => {
  const { state } = startMatch(fourGomoku, settings, 4, context);

  const next = fourGomoku.apply(state, { type: "withdrew", seat: 0, reason: "left" });

  expect(fourGomoku.turns(next)).toEqual([]);
});

test("知らない出来事を含む記録は再生できない", () => {
  const event = { type: "unknown" } as unknown as Event;

  expect(() => replay(fourGomoku, { settings, seatCount: 4, events: [event] })).toThrow(
    "未知の四人五目並べの出来事です",
  );
});

const registry = { fourGomoku: withClock(fourGomoku) } satisfies Record<string, Game>;
const timed = registry.fourGomoku;
const timedSettings = {
  clock: { type: "increment", mainMs: 60_000, incrementMs: 0 },
  game: settings,
} as const;

test("番でない席が抜けても番と期限を保つ", () => {
  const { state } = startMatch(timed, timedSettings, 4, context);

  const step = withdraw(timed, state, 2, "left", { ...context, now: 1000 });

  expect(timed.turns(step.state)).toEqual([{ seat: 0, number: 1 }]);
  expect(timed.deadline(step.state)).toBe(60_000);
  expect(step.state.game.withdrawn).toEqual([{ seat: 2, reason: "left" }]);
});

test("完成した席の時計は止まり、残りの席の時間切れで順位が決まる", () => {
  let { state } = startMatch(timed, timedSettings, 4, context);
  for (const [index, coordinate] of opening.split(" ").entries()) {
    const step = act(
      timed,
      state,
      {
        seat: index % 4,
        turn: index + 1,
        action: { square: squareOf(coordinate) },
      },
      { ...context, now: (index + 1) * 1000 },
    );
    if (!step.ok) throw new Error(step.reason);
    state = step.state;
  }
  expect(state.clock.running?.seat).toBe(1);
  expect(state.clock.remainingMs[0]).toBe(55_000);

  const first = expire(timed, state, { ...context, now: 73_000 });
  expect(first.state.clock.running?.seat).toBe(2);
  const second = expire(timed, first.state, { ...context, now: 129_000 });

  expect(second.state.clock.remainingMs[0]).toBe(55_000);
  expect(second.state.game.withdrawn).toEqual([
    { seat: 1, reason: "timeout" },
    { seat: 2, reason: "timeout" },
  ]);
  expect(timed.outcome(second.state)).toEqual([
    { seats: [0], rank: 1 },
    { seats: [3], rank: 2 },
    { seats: [2], rank: 3 },
    { seats: [1], rank: 4 },
  ]);
  expect(timed.deadline(second.state)).toBeNull();
});
