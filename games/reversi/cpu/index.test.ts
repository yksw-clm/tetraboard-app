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

function position(top: string, second: string, third: string) {
  const board = Array.from((top + second + third).padEnd(64, "."), (cell): Seat | null =>
    cell === "." ? null : Number(cell),
  );
  return { ...opening, board };
}

test.each(["easy", "normal"] as const)("%s は合法手だけで終局する", (level) => {
  for (const seed of [1, 42, 2026]) expect(play(seed, [level, level])).toHaveLength(2);
});

test.each([0, 1 - Number.EPSILON])("やさしいは角を取る (乱数 %s)", (edge) => {
  const view = position(".10.....", "........", "....01..");
  expect(legalMoves(view.board, 0)).toEqual([0, 22]);
  expect(reversiCpu.easy(view, 0, () => edge)).toEqual({ square: 0 });
});

test("ふつうは相手に角を渡す手を避ける", () => {
  const view = position(".0.1....", "..1.....", "..0.01..");
  const moves = legalMoves(view.board, 0);
  const givesCorner = moves.filter((square) => {
    const board = place(view.board, 0, square, flippedBy(view.board, 0, square));
    return legalMoves(board, 1).includes(0);
  });
  expect(givesCorner).toContain(2);
  expect(moves.length).toBeGreaterThan(givesCorner.length);
  const action = reversiCpu.normal(view, 0, () => 0);
  expect(action).not.toBeNull();
  expect(givesCorner).not.toContain(action?.square);
});

function randomFor(candidate: number) {
  let index = 0;
  return () => (index++ === candidate ? 0.99 : 0);
}

test.each(["easy", "normal"] as const)("%s は渡された乱数に従って選ぶ", (level) => {
  const choose = reversiCpu[level];
  const view = reversi.view(opening, 0);
  const first = choose(view, 0, randomFor(0));
  expect(first).toEqual({ square: 19 });
  expect(choose(view, 0, randomFor(0))).toEqual(first);
  expect(choose(view, 0, randomFor(1))).toEqual({ square: 26 });
});

test.each(["easy", "normal"] as const)("%s は凍結した表示で手を選べる", (level) => {
  const view = Object.freeze({
    ...reversi.view(opening, 0),
    board: Object.freeze([...opening.board]),
    turn: Object.freeze({ seat: 0, number: 1 }),
  });
  expect(reversiCpu[level](view, 0, () => 0)).toEqual({ square: 19 });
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
