import { flippedBy, place, type Square } from "@tetraboard/flip-board";
import type { ChooseAction, Seat } from "@tetraboard/game-core";
import {
  legalMoves,
  remainingSeats,
  type FourReversiTypes,
  type Position,
} from "../rules/index.ts";

const corners = new Set<Square>([0, 7, 56, 63]);

type Scoring = (
  position: Position,
  seat: Seat,
  square: Square,
  flipped: readonly Square[],
) => number;

function choose(score: Scoring, noise: number): ChooseAction<FourReversiTypes> {
  return (view, seat, random) => {
    if (view.turn?.seat !== seat) throw new Error("CPU の席に番がありません");

    const moves = legalMoves(view, seat);
    const cornerMoves = moves.filter((square) => corners.has(square));
    // 反転数や相手の応手による点差があっても、取れる角を優先する。
    const candidates = cornerMoves.length > 0 ? cornerMoves : moves;

    let best = null;
    let bestScore = -Infinity;
    for (const square of candidates) {
      const flipped = flippedBy(view.board, seat, square);
      const candidate = score(view, seat, square, flipped) + noise * random();
      if (candidate > bestScore) {
        best = { square };
        bestScore = candidate;
      }
    }
    return best;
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
      if (replies.some((reply) => corners.has(reply))) penalty += 25;
    }
    return 2 * flipped.length - penalty / opponents.length;
  }, 2),
};
