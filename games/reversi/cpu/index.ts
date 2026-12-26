import { flippedBy, place, type Board, type Square } from "@tetraboard/flip-board";
import type { ChooseAction, Seat } from "@tetraboard/game-core";
import { legalMoves, type ReversiTypes } from "../rules/index.ts";

const cornerNeighbors = new Map<Square, readonly Square[]>([
  [0, [1, 8, 9]],
  [7, [6, 14, 15]],
  [56, [48, 49, 57]],
  [63, [54, 55, 62]],
]);

type Scoring = (board: Board, seat: Seat, square: Square) => number;

function choose(score: Scoring, noise: number): ChooseAction<ReversiTypes> {
  return ({ board, turn }, seat, random) => {
    if (turn?.seat !== seat) throw new Error("CPU の席に番がありません");

    let best = null;
    let bestScore = -Infinity;
    for (const square of legalMoves(board, seat)) {
      const candidate = score(board, seat, square) + noise * random();
      if (candidate > bestScore) {
        best = { square };
        bestScore = candidate;
      }
    }
    return best;
  };
}

export const reversiCpu: {
  readonly easy: ChooseAction<ReversiTypes>;
  readonly normal: ChooseAction<ReversiTypes>;
} = {
  easy: choose(
    (board, seat, square) =>
      (cornerNeighbors.has(square) ? 100 : 0) + flippedBy(board, seat, square).length,
    4,
  ),
  normal: choose((board, seat, square) => {
    let score = cornerNeighbors.has(square) ? 30 : 0;
    for (const [corner, neighbors] of cornerNeighbors) {
      if (board[corner] === null && neighbors.includes(square)) score -= 8;
    }

    const next = place(board, seat, square, flippedBy(board, seat, square));
    const replies = legalMoves(next, 1 - seat);
    if (replies.some((reply) => cornerNeighbors.has(reply))) score -= 25;
    return score - replies.length;
  }, 3),
};
