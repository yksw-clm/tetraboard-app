import type { Seat } from "@tetraboard/game-core";

export type Square = number;

// 配列なら JSON に通したあとも、画面やテストから同じ形で読める。
export type Board = readonly (Seat | null)[];

const width = 8;
const size = width * width;
const directions = [
  [-1, -1],
  [-1, 0],
  [-1, 1],
  [0, -1],
  [0, 1],
  [1, -1],
  [1, 0],
  [1, 1],
];

const opening = Array<Seat | null>(size).fill(null);
opening[27] = opening[36] = 1;
opening[28] = opening[35] = 0;
export const initialBoard: Board = opening;

export function flippedBy(board: Board, seat: Seat, square: Square): readonly Square[] {
  const flipped: Square[] = [];
  if (board[square] !== null) return flipped;

  const row = Math.floor(square / width);
  const column = square % width;
  for (const [dr, dc] of directions) {
    const start = flipped.length;
    let r = row + dr;
    let c = column + dc;
    while (r >= 0 && r < width && c >= 0 && c < width) {
      const next = r * width + c;
      const owner = board[next];
      if (owner === null) break;
      if (owner === seat) break;
      flipped.push(next);
      r += dr;
      c += dc;
    }
    if (
      flipped.length > start &&
      (r < 0 || r >= width || c < 0 || c >= width || board[r * width + c] !== seat)
    ) {
      flipped.length = start;
    }
  }
  return flipped;
}

export function legalMoves(board: Board, seat: Seat): readonly Square[] {
  const moves: Square[] = [];
  for (let square = 0; square < size; square++) {
    if (flippedBy(board, seat, square).length > 0) {
      moves.push(square);
    }
  }
  return moves;
}

export function place(board: Board, seat: Seat, square: Square, flipped: readonly Square[]): Board {
  const next = board.slice();
  next[square] = seat;
  for (const other of flipped) next[other] = seat;
  return next;
}
