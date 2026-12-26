import { withClock } from "@tetraboard/clock";
import { act, expire, replay, startMatch, withdraw, type Game } from "@tetraboard/game-core";
import { expect, test } from "vitest";
import { shogi, type Event, type State } from "./index.ts";
import { initialSfen, readMove, readPosition } from "./test-position.ts";

const context = { now: 0, random: () => 0 };
const settings = {};
const firstWins = [
  { seats: [0], rank: 1 },
  { seats: [1], rank: 2 },
];
const secondWins = [
  { seats: [1], rank: 1 },
  { seats: [0], rank: 2 },
];
const draw = [
  { seats: [0], rank: 1 },
  { seats: [1], rank: 1 },
];

function start() {
  return startMatch(shogi, settings, 2, context);
}

function position(sfen: string, moveCount = 0): State {
  const { board, hands, seat } = readPosition(sfen);
  return shogi.apply(
    { ...shogi.initialState(settings, 2), board, hands, moveCount },
    {
      type: "turnStarted",
      turn: { seat, number: moveCount + 1 },
    },
  );
}

function advance(state: State, moves: string) {
  const events: Event[] = [];
  for (const text of moves.trim().split(/\s+/)) {
    if (state.turn === null) throw new Error(`${text}: 終局済み`);
    const { seat, number } = state.turn;
    const step = act(shogi, state, { seat, turn: number, action: readMove(text) }, context);
    if (!step.ok) throw new Error(`${number} ${text}: ${step.reason}`);
    events.push(...step.events);
    state = step.state;
  }
  return { state, events };
}

test("平手の初期配置で先手から始まる", () => {
  const { state } = start();
  const { board, hands } = readPosition(initialSfen);
  expect(state.board).toEqual(board);
  expect(state.hands).toEqual(hands);
  expect(shogi.turns(state)).toEqual([{ seat: 0, number: 1 }]);
  expect(shogi.deadline(state)).toBeNull();
});

test.each([
  [{}, {}],
  [{ extra: true }, {}],
  [[], {}],
  [null, null],
  [true, null],
])("設定 %j を読む", (input, expected) => {
  expect(shogi.parseSettings(input)).toEqual(expected);
});

test("2席で対局する", () => {
  expect(shogi.seatCounts(settings)).toEqual([2]);
});

const games = [
  [
    "K1",
    "b7b6 d1d2 e9d8 d3d4 c7c6 d2d3 b8g3+ e1d1 g3f3 d1e1 f3f2 e1f2 d9e9 B*c7 b9c7 h2c7+ d8e8 c7d7 e8d9 N*c7",
    20,
    secondWins,
  ],
  [
    "K2",
    "f9g8 c1d2 c7c6 d3d4 b8g3 h1g3 d9e8 b2c2 c6c5 B*c7 e9f9 c7e9+ f9e9 c3c4 c5c4 f1e2 B*i2 c2c4 i2h3+ c4c9 e9f8 c9g9+ f8g9 a1a2 R*f1",
    25,
    firstWins,
  ],
] as const;

test.each(games)("%s を終局まで指せる", (_name, moves, moveCount, outcome) => {
  const { state } = advance(start().state, moves);
  expect(state).toMatchObject({ moveCount, endReason: "checkmate", outcome, turn: null });
});

test.each(games)("%s の記録を JSON から再生できる", (_name, moves) => {
  const initial = start();
  const { state, events } = advance(initial.state, moves);
  const record = JSON.parse(
    JSON.stringify({ settings, seatCount: 2, events: [...initial.events, ...events] }),
  );
  expect(replay(shogi, record)).toEqual(state);
});

const pawnMate = "kn7/9/PG7/9/9/9/9/9/8K b -";
const rookChecks = "8k/9/9/9/9/9/9/9/K6R1 b -";
const startsInCheck = "8k/9/9/9/9/9/9/9/K7R w -";
const kings = "4k4/9/9/9/9/9/9/9/4K4 b -";
const repetition = " h8g8 b2c2 g8h8 c2b2";

test.each([
  ["突き歩詰め", pawnMate, "a3a2", 0, 1, "checkmate", firstWins],
  ["指せる手がない", "8k/6G2/8P/9/9/9/9/9/K8 b -", "a9b9", 0, 1, "no_moves", firstWins],
  ["千日手", initialSfen, repetition.repeat(3), 0, 12, "repetition", draw],
  [
    "先手の連続王手",
    rookChecks,
    " h9i9 i1h1 i9h9 h1i1".repeat(3),
    0,
    12,
    "perpetual_check",
    secondWins,
  ],
  [
    "王手の局面から始まる連続王手",
    startsInCheck,
    " i1h1 i9h9 h1i1 h9i9".repeat(3),
    0,
    12,
    "perpetual_check",
    secondWins,
  ],
  [
    "後手の連続王手",
    "k6r1/9/9/9/9/9/9/9/8K w -",
    " h1i1 i9h9 i1h1 h9i9".repeat(3),
    0,
    12,
    "perpetual_check",
    firstWins,
  ],
  [
    "王手でない手が混じる",
    "7k1/9/9/9/9/9/9/9/K5R2 b -",
    " g9h9 h1i1 h9g9 i1h1".repeat(3),
    0,
    12,
    "repetition",
    draw,
  ],
  [
    "最初の同一局面までの手は連続王手に含めない",
    "9/8k/9/9/9/9/9/9/1K5R1 b -",
    "b9a9 i2i1" + " h9i9 i1h1 i9h9 h1i1".repeat(3),
    0,
    14,
    "perpetual_check",
    secondWins,
  ],
  [
    "最初の同一局面の直後の手も連続王手の判定に含める",
    rookChecks,
    "h9g9 i1h1 g9h9 h1i1" + " h9i9 i1h1 i9h9 h1i1".repeat(2),
    0,
    12,
    "repetition",
    draw,
  ],
  ["499手のあと1手", kings, "e9e8", 499, 500, "move_limit", draw],
  ["500手目の王手が解けた", rookChecks, "h9i9 i1h1", 499, 501, "move_limit", draw],
  ["500手目で詰み", pawnMate, "a3a2", 499, 500, "checkmate", firstWins],
  ["500手目で千日手", initialSfen, repetition.repeat(3), 488, 500, "repetition", draw],
] as const)("%s の終局", (_name, sfen, moves, before, moveCount, endReason, outcome) => {
  const { state } = advance(position(sfen, before), moves);
  expect(state).toMatchObject({ endReason, outcome, moveCount, turn: null });
});

test.each([
  ["第3回の同一局面", initialSfen, repetition.repeat(2), 0, { seat: 0, number: 9 }],
  [
    "持ち駒が違えば別の局面",
    "4k4/9/9/9/4r4/9/9/9/K8 b 4P",
    " P*d5 e5d5 a9b9 d5c5 b9a9 c5e5".repeat(3),
    0,
    { seat: 0, number: 19 },
  ],
  [
    "成りが違えば別の局面",
    "4k4/9/9/9/9/9/9/9/K7R b -",
    " i9h9 e1d1 h9i9 d1e1".repeat(2) + " i9i3+ e1d1 i3i9 d1e1",
    0,
    { seat: 0, number: 13 },
  ],
  [
    "番が違えば別の局面",
    kings,
    "e9e8 e1d1 e8d9 d1e1 d9e9 e1e2 e9d9 e2d1 d9e9 d1e1 e9e8 e1d1 e8d9 d1e1 d9e9",
    0,
    { seat: 1, number: 16 },
  ],
  ["498手のあと1手", kings, "e9e8", 498, { seat: 1, number: 500 }],
  ["500手目が王手", rookChecks, "h9i9", 499, { seat: 1, number: 501 }],
] as const)("%s では次の番へ進む", (_name, sfen, moves, before, turn) => {
  const { state } = advance(position(sfen, before), moves);
  expect(state).toMatchObject({ endReason: null, outcome: null, turn });
});

test("両者とも連続王手なら引き分ける", () => {
  const initial = position(startsInCheck);
  const { events } = advance(initial, " i1h1 i9h9 h1i1 h9i9".repeat(2) + " i1h1 i9h9 h1i1");
  // 実際の両者連続王手の棋譜がないため、保存済みの王手の印を使って判定を試す。
  const state = events.reduce(
    (current, event) =>
      shogi.apply(current, event.type === "moved" ? { ...event, check: true } : event),
    initial,
  );

  const result = advance(state, "h9i9");

  expect(result.state).toMatchObject({ endReason: "repetition", outcome: draw });
});

test("指せない手を断って同じ番号で指せる", () => {
  const { state } = start();
  const before = structuredClone(state);

  const step = act(shogi, state, { seat: 0, turn: 1, action: readMove("e7e5") }, context);

  expect(step).toEqual({ ok: false, reason: "illegal_move" });
  expect(state).toEqual(before);
  expect(advance(state, "e7e6").state.turn).toEqual({ seat: 1, number: 2 });
});

test.each([
  [0, 1, { type: "move", from: 58, to: 49 }, "invalid_action"],
  [0, 1, { type: "drop", kind: "king", to: 40 }, "invalid_action"],
  [1, 1, readMove("e7e6"), "not_your_turn"],
  [0, 0, readMove("e7e6"), "not_your_turn"],
])("席 %i の番号 %i の操作を断る", (seat, turn, action, reason) => {
  expect(act(shogi, start().state, { seat, turn, action }, context)).toEqual({ ok: false, reason });
});

test.each([
  [0, "resigned", secondWins],
  [0, "left", secondWins],
  [0, "disconnected", secondWins],
  [1, "resigned", firstWins],
  [1, "left", firstWins],
  [1, "disconnected", firstWins],
] as const)("席 %i の離脱 %s で相手が勝つ", (seat, reason, outcome) => {
  const { state } = start();
  const result = withdraw(shogi, state, seat, reason, context);

  expect(result.events).toEqual([{ type: "finished", reason, outcome }]);
  expect(result.state).toMatchObject({
    board: state.board,
    outcome,
    endReason: reason,
    turn: null,
  });
});

test("今は指せない手も記録どおり再生する", () => {
  const initial = start();
  const move = readMove("e7e5");

  const state = replay(shogi, {
    settings,
    seatCount: 2,
    events: [
      ...initial.events,
      { type: "moved", seat: 0, move, check: true },
      { type: "finished", reason: "perpetual_check", outcome: secondWins },
    ],
  });

  expect(state.board[40]).toEqual({ seat: 0, kind: "pawn", promoted: false });
  expect(state.board[58]).toBeNull();
  expect(state).toMatchObject({
    lastMove: { seat: 0, move, check: true },
    outcome: secondWins,
    endReason: "perpetual_check",
    turn: null,
  });
});

test("知らない出来事は再生時に例外になる", () => {
  const event = { type: "unknown" } as unknown as Event;
  expect(() => replay(shogi, { settings, seatCount: 2, events: [event] })).toThrow(
    "未知の将棋の出来事",
  );
});

test("観戦者に局面履歴を配らない", () => {
  const { state } = start();
  expect(shogi.view(state, "spectator")).not.toHaveProperty("history");
});

const registry = { shogi: withClock(shogi) } satisfies Record<string, Game>;
const timedSettings = {
  clock: { type: "increment", mainMs: 60_000, incrementMs: 0 },
  game: settings,
} as const;

test.each([
  [0, secondWins],
  [1, firstWins],
] as const)("席 %i の時間切れで相手が勝つ", (seat, outcome) => {
  const game = registry.shogi;
  let { state } = startMatch(game, timedSettings, 2, context);
  if (seat === 1) {
    const step = act(game, state, { seat: 0, turn: 1, action: readMove("e7e6") }, context);
    if (!step.ok) throw new Error(step.reason);
    state = step.state;
  }

  const result = expire(game, state, { ...context, now: 60_000 });

  expect(game.view(result.state, "spectator").game).toMatchObject({
    board: game.view(state, "spectator").game.board,
    outcome,
    endReason: "timeout",
  });
  expect(game.deadline(result.state)).toBeNull();
});

test("着手を断っても時計の期限を延ばさない", () => {
  const game = registry.shogi;
  const { state } = startMatch(game, timedSettings, 2, context);

  const step = act(
    game,
    state,
    { seat: 0, turn: 1, action: readMove("e7e5") },
    { ...context, now: 5_000 },
  );

  expect(step).toEqual({ ok: false, reason: "illegal_move" });
  expect(game.deadline(state)).toBe(60_000);
});
