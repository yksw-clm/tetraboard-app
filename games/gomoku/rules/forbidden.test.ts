import { expect, test } from "vitest";
import { emptyBoard, place } from "@tetraboard/line-board";
import { forbiddenReasons } from "./index.ts";

test.each([
  ["三三", "f8 g8 h9 h10", "", ["double_three"]],
  ["1つ飛んだ三も数える", "e8 g8 h9 h10", "", ["double_three"]],
  ["片端がふさがった三は数えない", "f8 g8 h9 h10", "e8", []],
  ["両側の1つ先に白があり、両端の空いた四にできない", "f8 g8 h9 h10", "d8 j8", []],
  ["片側の1つ先だけに白があるなら三", "f8 g8 h9 h10", "d8", ["double_three"]],
  ["両端の空いた四は1つ", "f8 g8 i8", "", []],
  ["四と三が1つずつ", "e8 f8 g8 h9 h10", "d8", []],
  ["四四。片端がふさがっていても四", "e8 f8 g8 h9 h10 h11", "d8 h12", ["double_four"]],
  ["同じ列に2つの四", "d8 f8 g8 j8", "", ["double_four"]],
  ["同じ列に2つの四（別の形）", "e8 g8 i8 k8", "", ["double_four"]],
  ["長連", "e8 f8 g8 i8 j8", "", ["overline"]],
  ["6つにしかならない四は数えない", "c8 e8 f8 g8 h9 h10 h11", "i8", []],
  ["五連と長連が同時なら打てる", "d8 e8 f8 g8 i8 h4 h5 h6 h7", "", []],
  ["五連と四四が同時なら打てる", "h4 h5 h6 h7 e8 f8 g8 i9 j10 k11", "", []],
  [
    "伸ばす手がどちらも長連になる三は数えない",
    "f8 g8 h9 h10 e4 e5 e6 e7 e9 i4 i5 i6 i7 i9",
    "",
    [],
  ],
  ["伸ばす手がどちらも四四になる三は数えない", "f8 g8 h9 h10 e5 e6 e7 i5 i6 i7", "", []],
  ["片側だけが四四なら三", "f8 g8 h9 h10 e5 e6 e7", "", ["double_three"]],
  ["伸ばす手が同時に五連を作る三は数えない", "f8 g8 h9 h10 e4 e5 e6 e7 i4 i5 i6 i7", "", []],
  ["伸ばす手（g9）が三三になる三は数えない", "g7 i7 f8 g8 f10 h10", "", []],
  ["三三と四四を両方返す", "e8 f8 g8 e5 f6 g7 h9 h10 i7 j6", "", ["double_three", "double_four"]],
  ["四四と長連を両方返す", "e8 f8 g8 i8 j8 h9 h10 h11 i9 j10 k11", "", ["double_four", "overline"]],
])("%s", (_name, black, white, reasons) => {
  let board = emptyBoard;
  for (const [seat, coordinates] of [black, white].entries()) {
    for (const coordinate of coordinates.split(" ").filter(Boolean)) {
      const square = (Number(coordinate.slice(1)) - 1) * 15 + coordinate.charCodeAt(0) - 97;
      board = place(board, seat, square);
    }
  }

  expect(forbiddenReasons(board, 112)).toEqual(reasons);
});
