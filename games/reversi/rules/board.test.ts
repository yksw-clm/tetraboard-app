import { expect, test } from "vitest";
import { flippedBy, initialBoard, legalMoves, place, type Board } from "./board.ts";

const rays = [
  [18, 9],
  [19, 11],
  [20, 13],
  [26, 25],
  [28, 29],
  [34, 41],
  [35, 43],
  [36, 45],
];

function position(stones: readonly (readonly [number, number])[]): Board {
  const board = Array<number | null>(64).fill(null);
  for (const [square, seat] of stones) board[square] = seat;
  return Object.freeze(board);
}

test.each(rays)("マス %i の方向だけ反転する", (other, anchor) => {
  const board = position([
    [other, 1],
    [anchor, 0],
  ]);
  expect(flippedBy(board, 0, 27)).toEqual([other]);
});

test("一手で8方向を反転する", () => {
  const board = position(
    rays.flatMap(([other, anchor]) => [
      [other, 1],
      [anchor, 0],
    ]),
  );
  expect(flippedBy(board, 0, 27)).toEqual(rays.map(([other]) => other));
});

test("自分の石で閉じた列だけをまとめて反転する", () => {
  const board = position([
    [28, 1],
    [29, 2],
    [30, 0],
    [26, 1],
    [24, 0],
    [35, 1],
  ]);
  const flipped = flippedBy(board, 0, 27);
  expect(flipped).toEqual([28, 29]);
  expect(place(board, 0, 27, Object.freeze(flipped)).slice(24, 32)).toEqual([
    0,
    null,
    1,
    0,
    0,
    0,
    0,
    null,
  ]);
});

test.each([
  [7, 8, 9],
  [8, 7, 6],
  [7, 16, 25],
])("盤の端にあるマス %i から隣の行へ回り込まない", (square, other, anchor) => {
  expect(
    flippedBy(
      position([
        [other, 1],
        [anchor, 0],
      ]),
      0,
      square,
    ),
  ).toEqual([]);
});

test.each([0, 1])("席 %i の石で埋まったマスには置けない", (owner) => {
  const board = position([
    [27, owner],
    [28, 1],
    [29, 0],
  ]);
  expect(flippedBy(board, 0, 27)).toEqual([]);
});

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
