import type { Seat } from "@tetraboard/game-core";

export type Square = number;
export type Board = readonly (Seat | null)[];

export interface Run {
  readonly squares: readonly Square[];
  readonly ends: readonly Square[];
}

const size = 15;
const directions = [
  [1, 0],
  [0, 1],
  [1, 1],
  [-1, 1],
] as const;

export const emptyBoard: Board = Array<null>(size * size).fill(null);

export function place(board: Board, seat: Seat, square: Square): Board {
  const next = board.slice();
  next[square] = seat;
  return next;
}

export function runsThrough(board: Board, square: Square): readonly Run[] {
  const col = square % size;
  const row = Math.floor(square / size);
  const seat = board[square];
  return directions.map(([dx, dy]) => {
    const squares = [square];
    const ends: Square[] = [];
    for (const sign of [-1, 1]) {
      let x = col + sign * dx;
      let y = row + sign * dy;
      while (x >= 0 && x < size && y >= 0 && y < size) {
        const next = y * size + x;
        if (board[next] !== seat) {
          if (board[next] === null) ends.push(next);
          break;
        }
        if (sign < 0) squares.unshift(next);
        else squares.push(next);
        x += sign * dx;
        y += sign * dy;
      }
    }
    return { squares, ends };
  });
}
