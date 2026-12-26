import { expect, test } from "vitest";
import { flippedBy, place, type Board } from "@tetraboard/flip-board";
import { initialBoard, legalMoves } from "./board.ts";

test("初期局面の合法手をマス番号順に返す", () => {
  expect(legalMoves(initialBoard, 0)).toEqual([19, 26, 37, 44]);
  expect(legalMoves(initialBoard, 1)).toEqual([20, 29, 34, 43]);
});

// https://aartbik.blogspot.com/2009/02/perft-for-reversi.html
// 置ける場所がなく番を渡すのを1手と数え、両席とも打てない局面は深さが残っていても葉1つと数える。
function perft(board: Board, seat: number, depth: number): number {
  if (depth === 0) return 1;
  const moves = legalMoves(board, seat);
  const opponent = 1 - seat;
  if (moves.length === 0) {
    return legalMoves(board, opponent).length === 0 ? 1 : perft(board, opponent, depth - 1);
  }
  if (depth === 1) return moves.length;
  let count = 0;
  for (const square of moves) {
    count += perft(place(board, seat, square, flippedBy(board, seat, square)), opponent, depth - 1);
  }
  return count;
}

test.each([
  [1, 4],
  [2, 12],
  [3, 56],
  [4, 244],
  [5, 1396],
  [6, 8200],
  [7, 55092],
  [8, 390216],
  [9, 3005288],
])(
  "perft 深さ %i が %i と一致する",
  (depth, expected) => {
    expect(perft(initialBoard, 0, depth)).toBe(expected);
  },
  15000,
);
