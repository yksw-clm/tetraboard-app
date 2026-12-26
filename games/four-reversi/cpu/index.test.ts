import { flippedBy, place } from "@tetraboard/flip-board";
import { act, startMatch, withdraw, type Seat } from "@tetraboard/game-core";
import { expect, test } from "vitest";
import { fourReversi, legalMoves, type State } from "../rules/index.ts";
import { fourReversiCpu } from "./index.ts";

const context = { now: 0, random: () => 0 };
const opening = startMatch(fourReversi, {}, 4, context).state;
const corners = [0, 7, 56, 63];
const levels = ["easy", "normal"] as const;

function seededRandom(seed: number) {
  return () => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return seed / 2 ** 32;
  };
}

function play(seatLevels: readonly (typeof levels)[number][], seed: number, departure = false) {
  const random = seededRandom(seed);
  let state = opening;
  for (let move = 0; move < 56 && state.turn !== null; move++) {
    if (departure && move === 12) {
      state = withdraw(fourReversi, state, state.turn.seat, "left", context).state;
    }
    if (state.turn === null) break;

    const { seat, number } = state.turn;
    const action = fourReversiCpu[seatLevels[seat]](fourReversi.view(state, seat), seat, random);
    if (action === null) throw new Error(`種 ${seed} の ${number} 手目に着手しなかった`);
    const step = act(fourReversi, state, { seat, turn: number, action }, context);
    if (!step.ok) throw new Error(`種 ${seed} の ${number} 手目が失敗した (${step.reason})`);
    state = step.state;
  }
  return state;
}

function position(rows: string): State {
  const board = Array.from(rows.replaceAll("/", ""), (cell): Seat | null =>
    cell === "." ? null : Number(cell),
  );
  return { ...opening, board };
}

test.each(levels)("%s は合法手だけで終局する", (level) => {
  const state = play([level, level, level, level], 42);
  expect(state.turn).toBeNull();
  expect(state.outcome).toHaveLength(4);
});

test.each(levels)("%s は途中で席が抜けても合法手だけで終局する", (level) => {
  const state = play([level, level, level, level], 2026, true);
  expect(state.turn).toBeNull();
  expect(state.outcome).toHaveLength(4);
  expect(state.withdrawn).toHaveLength(1);
  expect(state.outcome?.at(-1)).toEqual({ seats: [state.withdrawn[0].seat], rank: 4 });
});

test.each(levels)("%s は角が取れるなら取る", (level) => {
  const view = position(".110..../......../.320..../......../.123..../......../......../........");
  const moves = legalMoves(view, 0);
  expect(moves.filter((square) => corners.includes(square))).toEqual([0]);
  expect(moves.length).toBeGreaterThan(1);

  const chosen = moves.map((_, highRoll) => {
    let index = 0;
    return fourReversiCpu[level](view, 0, () => (index++ === highRoll ? 1 - Number.EPSILON : 0))
      ?.square;
  });
  expect(new Set(chosen)).toEqual(new Set([0]));
});

test("ふつうは相手に角を渡す手を避ける", () => {
  const view = position("......../....3.../...03.../...033../..213.../..121.../.1302.../........");
  const moves = legalMoves(view, 0);
  const safe = moves.filter((square) => {
    const board = place(view.board, 0, square, flippedBy(view.board, 0, square));
    return [1, 2, 3].every((seat) =>
      legalMoves({ ...view, board }, seat).every((reply) => !corners.includes(reply)),
    );
  });
  expect(moves).toContain(48);
  expect(safe).toEqual([30, 37]);

  expect(safe).toContain(fourReversiCpu.normal(view, 0, () => 0)?.square);
});

test.each(levels)("%s は渡された乱数に従って選ぶ", (level) => {
  const view = fourReversi.view(opening, 0);
  const choose = fourReversiCpu[level];
  const moves = legalMoves(view, 0);
  const choices = [1, 42, 137, 2026].map((seed) => {
    const action = choose(view, 0, seededRandom(seed));
    expect(choose(view, 0, seededRandom(seed))).toEqual(action);
    expect(moves).toContain(action?.square);
    return action?.square;
  });
  expect(new Set(choices).size).toBeGreaterThan(1);
});

test.each(levels)("%s は凍結した離脱後の表示で手を選べる", (level) => {
  const state = withdraw(fourReversi, opening, 2, "left", context).state;
  const view = Object.freeze({
    ...fourReversi.view(state, 0),
    board: Object.freeze([...state.board]),
    turn: Object.freeze({ seat: 0, number: 1 }),
    passed: Object.freeze([]),
    withdrawn: Object.freeze(state.withdrawn.map((entry) => Object.freeze({ ...entry }))),
  });
  expect(legalMoves(view, 0)).toContain(fourReversiCpu[level](view, 0, () => 0)?.square);
});

test.each(levels)("%s は番でない席から手を選べない", (level) => {
  const view = fourReversi.view(opening, 1);
  expect(() => fourReversiCpu[level](view, 1, () => 0)).toThrow("CPU の席に番がありません");
});

test("ふつうは席を入れ替えた200局で1位を75局分以上取る", () => {
  let firstPlaces = 0;
  for (const normal of [0, 1, 2, 3]) {
    const seatLevels = [0, 1, 2, 3].map((seat) => (seat === normal ? "normal" : "easy"));
    for (let seed = 1; seed <= 50; seed++) {
      const { outcome } = play(seatLevels, seed);
      if (outcome === null) throw new Error(`席 ${normal}、種 ${seed} の対局が未完了`);
      const first = outcome.filter(({ rank }) => rank === 1);
      if (first.some(({ seats }) => seats.includes(normal))) firstPlaces += 1 / first.length;
    }
  }
  expect(firstPlaces).toBeGreaterThanOrEqual(75);
});
