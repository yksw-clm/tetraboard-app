import { flippedBy, type Board, type Square } from "@tetraboard/flip-board";
import type { Seat } from "@tetraboard/game-core";

export type { Board, Square } from "@tetraboard/flip-board";

const opening = Array<Seat | null>(64).fill(null);
opening[27] = opening[36] = 1;
opening[28] = opening[35] = 0;
export const initialBoard: Board = opening;

export function legalMoves(board: Board, seat: Seat): readonly Square[] {
  const moves: Square[] = [];
  for (let square = 0; square < board.length; square++) {
    if (flippedBy(board, seat, square).length > 0) moves.push(square);
  }
  return moves;
}
