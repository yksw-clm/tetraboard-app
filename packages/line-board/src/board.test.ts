import { expect, test } from "vitest";
import { emptyBoard, place, runsThrough } from "./board.ts";

test("4方向の並びと空いた両端を返す", () => {
  const board = [96, 97, 98, 111, 112, 113, 126, 127, 128].reduce(
    (current, square) => place(current, 0, square),
    emptyBoard,
  );

  expect(runsThrough(board, 112)).toEqual([
    { squares: [111, 112, 113], ends: [110, 114] },
    { squares: [97, 112, 127], ends: [82, 142] },
    { squares: [96, 112, 128], ends: [80, 144] },
    { squares: [98, 112, 126], ends: [84, 140] },
  ]);
});

test("相手の石と盤の端は空いた端に含まない", () => {
  const board = place(place(place(emptyBoard, 0, 0), 0, 1), 1, 2);

  expect(runsThrough(board, 0)).toContainEqual({ squares: [0, 1], ends: [] });
});

test("右端と次の行の左端は横にも斜めにもつながらない", () => {
  const board = [11, 12, 13, 14, 15, 30].reduce(
    (current, square) => place(current, 0, square),
    emptyBoard,
  );

  expect(runsThrough(board, 14)).toEqual([
    { squares: [11, 12, 13, 14], ends: [10] },
    { squares: [14], ends: [29] },
    { squares: [14], ends: [] },
    { squares: [14], ends: [28] },
  ]);
});

test("着手しても渡した盤は変わらない", () => {
  const board = Object.freeze(emptyBoard.slice());

  const next = place(board, 1, 224);

  expect(next[224]).toBe(1);
  expect(board.every((stone) => stone === null)).toBe(true);
});
