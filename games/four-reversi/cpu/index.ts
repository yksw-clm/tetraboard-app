import { chooseSquare, cornerSquares, flippedBy, place, type Square } from "@tetraboard/flip-board";
import type { ChooseAction, Seat } from "@tetraboard/game-core";
import {
  legalMoves,
  remainingSeats,
  type FourReversiTypes,
  type Position,
} from "../rules/index.ts";

const width = 8;

function isEdge(square: Square): boolean {
  const row = Math.floor(square / width);
  const column = square % width;
  return row === 0 || row === width - 1 || column === 0 || column === width - 1;
}

type Scoring = (
  position: Position,
  seat: Seat,
  square: Square,
  flipped: readonly Square[],
) => number;

function choose(score: Scoring, noise: number): ChooseAction<FourReversiTypes> {
  return (view, seat, random) => {
    if (view.turn?.seat !== seat) throw new Error("CPU の席に番がありません");

    const square = chooseSquare(
      legalMoves(view, seat),
      (move) => score(view, seat, move, flippedBy(view.board, seat, move)),
      noise,
      random,
    );
    return square === null ? null : { square };
  };
}

export const fourReversiCpu: {
  readonly easy: ChooseAction<FourReversiTypes>;
  readonly normal: ChooseAction<FourReversiTypes>;
} = {
  easy: choose((_position, _seat, _square, flipped) => flipped.length, 4),
  normal: choose((position, seat, square, flipped) => {
    const next = { ...position, board: place(position.board, seat, square, flipped) };
    const opponents = remainingSeats(position).filter((other) => other !== seat);
    let penalty = 0;
    for (const opponent of opponents) {
      const replies = legalMoves(next, opponent);
      penalty += replies.length;
      if (replies.some((reply) => cornerSquares.includes(reply))) penalty += 25;
    }
    return 2 * flipped.length + (isEdge(square) ? 6 : 0) - penalty / opponents.length;
  }, 2),
};
