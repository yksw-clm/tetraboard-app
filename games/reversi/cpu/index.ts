import {
  chooseSquare,
  cornerSquares,
  flippedBy,
  place,
  type Board,
  type Square,
} from "@tetraboard/flip-board";
import type { ChooseAction, Seat } from "@tetraboard/game-core";
import { legalMoves, type ReversiTypes } from "../rules/index.ts";

const width = 8;
const cornerNeighbors = cornerSquares.map((corner) => {
  const horizontal = corner % width === 0 ? 1 : -1;
  const vertical = corner < width ? width : -width;
  return {
    corner,
    neighbors: [corner + horizontal, corner + vertical, corner + horizontal + vertical],
  };
});

type Scoring = (board: Board, seat: Seat, square: Square) => number;

function choose(score: Scoring, noise: number): ChooseAction<ReversiTypes> {
  return ({ board, turn }, seat, random) => {
    if (turn?.seat !== seat) throw new Error("CPU の席に番がありません");

    const square = chooseSquare(
      legalMoves(board, seat),
      (move) => score(board, seat, move),
      noise,
      random,
    );
    return square === null ? null : { square };
  };
}

export const reversiCpu: {
  readonly easy: ChooseAction<ReversiTypes>;
  readonly normal: ChooseAction<ReversiTypes>;
} = {
  easy: choose((board, seat, square) => flippedBy(board, seat, square).length, 4),
  normal: choose((board, seat, square) => {
    let score = 0;
    for (const { corner, neighbors } of cornerNeighbors) {
      if (board[corner] === null && neighbors.includes(square)) score -= 8;
    }

    const next = place(board, seat, square, flippedBy(board, seat, square));
    const replies = legalMoves(next, 1 - seat);
    if (replies.some((reply) => cornerSquares.includes(reply))) score -= 25;
    return score - replies.length;
  }, 3),
};
