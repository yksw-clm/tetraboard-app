import { flippedBy, place } from "@tetraboard/flip-board";
import { act, startMatch, type Seat } from "@tetraboard/game-core";
import { expect, test } from "vitest";
import { legalMoves, reversi } from "../rules/index.ts";
import { reversiCpu } from "./index.ts";

const context = { now: 0, random: () => 0 };
const opening = startMatch(reversi, {}, 2, context).state;

function seededRandom(seed: number) {
  return () => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return seed / 2 ** 32;
  };
}

function play(seed: number, levels: readonly (keyof typeof reversiCpu)[]) {
  const random = seededRandom(seed);
  let state = opening;
  for (let move = 0; move < 60 && state.turn !== null; move++) {
    const { seat, number } = state.turn;
    const action = reversiCpu[levels[seat]](reversi.view(state, seat), seat, random);
    if (action === null) throw new Error(`種 ${seed} の ${number} 手目に着手しなかった`);
    const step = act(reversi, state, { seat, turn: number, action }, context);
    if (!step.ok) throw new Error(`種 ${seed} の ${number} 手目が失敗した (${step.reason})`);
    state = step.state;
  }
  if (state.turn !== null || state.outcome === null) throw new Error(`種 ${seed} の対局が未完了`);
  return state.outcome;
}

function position(rows: string) {
  const board = Array.from(rows.replaceAll("/", ""), (cell): Seat | null =>
    cell === "." ? null : Number(cell),
  );
  return { ...opening, board };
}

test.each(["easy", "normal"] as const)("%s は合法手だけで終局する", (level) => {
  for (const seed of [1, 42, 2026]) expect(play(seed, [level, level])).toHaveLength(2);
});

test.each([0, 1 - Number.EPSILON])("やさしいは角を取る (乱数の上限 %s)", (edge) => {
  const view = position("......../......../.1..1.../..110..0/.000000./..0.0111/......1./........");
  expect(chosenSquares("easy", view, edge)).toEqual(new Set([63]));
});

test.each([0, 1 - Number.EPSILON])("ふつうは角を取る (乱数の上限 %s)", (edge) => {
  let state = opening;
  for (const square of [26, 34, 41, 18, 20, 42, 44, 13, 25, 52, 53, 16, 45, 54, 49, 43, 6, 17]) {
    const [{ seat, number }] = reversi.turns(state);
    const step = act(reversi, state, { seat, turn: number, action: { square } }, context);
    if (!step.ok) throw new Error(step.reason);
    state = step.state;
  }

  expect(state.turn).toEqual({ seat: 0, number: 19 });
  expect(chosenSquares("normal", reversi.view(state, 0), edge)).toEqual(new Set([63]));
});

test("ふつうは相手に角を渡す手を避ける", () => {
  const view = position("......../.0....../..0...../.11111../...00.../....0.../......../........");
  const moves = legalMoves(view.board, 0);
  const safeMoves = moves.filter((square) => {
    const next = place(view.board, 0, square, flippedBy(view.board, 0, square));
    return !legalMoves(next, 1).some((reply) => [0, 7, 56, 63].includes(reply));
  });

  expect(safeMoves.length).toBeLessThan(moves.length);
  expect(safeMoves).toContain(reversiCpu.normal(view, 0, () => 0)?.square);
});

test("番でない席を渡すと例外になる", () => {
  const view = reversi.view(opening, 1);
  expect(() => reversiCpu.easy(view, 1, () => 0)).toThrow("CPU の席に番がありません");
});

function chosenSquares(level: keyof typeof reversiCpu, view: typeof opening, edge: number) {
  const moves = legalMoves(view.board, 0);
  // 大きい値を渡す位置をずらし、どの候補から採点しても角が残ることを確かめる。
  return new Set(
    moves.map((_, roll) => {
      let index = 0;
      const random = () => (index++ === roll ? edge : 0);
      return reversiCpu[level](view, 0, random)?.square;
    }),
  );
}

test.each(["easy", "normal"] as const)("%s は渡された乱数に従って選ぶ", (level) => {
  const choose = reversiCpu[level];
  const view = reversi.view(opening, 0);
  const moves = legalMoves(view.board, 0);
  const chosen = new Set<number>();
  for (const seed of [1, 2, 3, 4, 5, 6, 7, 8]) {
    const first = choose(view, 0, seededRandom(seed));
    expect(choose(view, 0, seededRandom(seed))).toEqual(first);
    if (first === null) throw new Error("初手を選ばなかった");
    expect(moves).toContain(first.square);
    chosen.add(first.square);
  }
  expect(chosen.size).toBeGreaterThan(1);
});

test.each(["easy", "normal"] as const)("%s は凍結した表示で手を選べる", (level) => {
  const view = Object.freeze({
    ...reversi.view(opening, 0),
    board: Object.freeze([...opening.board]),
    turn: Object.freeze({ seat: 0, number: 1 }),
  });
  expect(legalMoves(view.board, 0)).toContain(reversiCpu[level](view, 0, () => 0)?.square);
});

test("ふつうは先後を入れ替えた40局でやさしいに勝ち越す", () => {
  let wins = 0;
  for (let seed = 1; seed <= 20; seed++) {
    const matches = [play(seed, ["normal", "easy"]), play(seed, ["easy", "normal"])];
    for (const [normal, outcome] of matches.entries()) {
      const [first, second] = outcome;
      if (first.rank < second.rank && first.seats.includes(normal)) wins++;
    }
  }
  expect(wins).toBeGreaterThanOrEqual(30);
});
