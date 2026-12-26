import type { Game, Seat, Side, Turn, WithdrawReason } from "@tetraboard/game-core";
import {
  emptyHand,
  handKinds,
  parseMove,
  pieceRules,
  sameMove,
  type Board,
  type Move,
  type Piece,
  type PieceKind,
  type Position,
} from "./board.ts";

export type Settings = Readonly<Record<string, never>>;
export type Action = Move;
export type EndReason =
  | WithdrawReason
  | "checkmate"
  | "no_moves"
  | "repetition"
  | "perpetual_check"
  | "move_limit";
export type Event =
  | { readonly type: "turnStarted"; readonly turn: Turn }
  | { readonly type: "moved"; readonly seat: Seat; readonly move: Move; readonly check: boolean }
  | { readonly type: "finished"; readonly reason: EndReason; readonly outcome: readonly Side[] };

export interface State extends Position {
  readonly turn: Turn | null;
  readonly moveCount: number;
  readonly lastMove: { readonly seat: Seat; readonly move: Move; readonly check: boolean } | null;
  readonly history: readonly { readonly key: string; readonly check: boolean }[];
  readonly endReason: EndReason | null;
  readonly outcome: readonly Side[] | null;
}

export type View = Omit<State, "history">;

export interface ShogiTypes {
  settings: Settings;
  state: State;
  action: Action;
  event: Event;
  view: View;
}

const boardRules = pieceRules([0, 2]);
export const { legalMoves, play } = boardRules;

const moveLimit = 500;
const backRank: readonly PieceKind[] = [
  "lance",
  "knight",
  "silver",
  "gold",
  "king",
  "gold",
  "silver",
  "knight",
  "lance",
];

function initialBoard(): Board {
  const board = Array<Piece | null>(81).fill(null);
  function place(square: number, kind: PieceKind) {
    board[square] = { seat: 0, kind, promoted: false };
    board[80 - square] = { seat: 1, kind, promoted: false };
  }
  for (const [file, kind] of backRank.entries()) {
    place(72 + file, kind);
    place(54 + file, "pawn");
  }
  place(64, "bishop");
  place(70, "rook");
  return board;
}

function positionKey({ board, hands }: Position, seat: Seat): string {
  return JSON.stringify([
    seat,
    board.map((piece) => (piece === null ? null : [piece.seat, piece.kind, piece.promoted])),
    hands.map((hand) => handKinds.map((kind) => hand[kind])),
  ]);
}

function finish(reason: EndReason, winner: Seat | null): Event {
  const first = winner ?? 0;
  return {
    type: "finished",
    reason,
    outcome: [
      { seats: [first], rank: 1 },
      { seats: [1 - first], rank: winner === null ? 1 : 2 },
    ],
  };
}

function repetition(
  history: State["history"],
  key: string,
  seat: Seat,
  check: boolean,
): Event | null {
  let matches = 0;
  let first = history.length;
  while (first > 0) {
    first--;
    if (history[first].key === key && ++matches === 3) break;
  }
  if (matches < 3) return null;

  // 履歴の印は直前の手に属する。最初の同一局面に至った手は区間に含めない。
  const continuous = [true, true];
  continuous[seat] = check;
  for (let i = first + 1; i < history.length; i++) {
    const mover = (history.length - i) % 2 === 0 ? seat : 1 - seat;
    if (!history[i].check) continuous[mover] = false;
  }
  if (continuous[0] === continuous[1]) return finish("repetition", null);
  return finish("perpetual_check", continuous[0] ? 1 : 0);
}

export const shogi: Game<ShogiTypes> = {
  parseSettings: (input) => (input !== null && typeof input === "object" ? {} : null),
  seatCounts: () => [2],
  initialState: () => ({
    board: initialBoard(),
    hands: [emptyHand, emptyHand],
    turn: null,
    moveCount: 0,
    lastMove: null,
    history: [],
    endReason: null,
    outcome: null,
  }),
  start: () => [{ type: "turnStarted", turn: { seat: 0, number: 1 } }],
  parseAction: parseMove,
  decide(state, seat, move) {
    if (state.turn?.seat !== seat) return { ok: false, reason: "not_your_turn" };
    if (!legalMoves(state, seat).some((legal) => sameMove(legal, move))) {
      return { ok: false, reason: "illegal_move" };
    }
    const opponent = 1 - seat;
    const next = play(state, seat, move);
    const check = boardRules.inCheck(next.board, opponent);
    const moved = { type: "moved", seat, move, check } as const;
    if (!boardRules.canMove(next, opponent)) {
      return { ok: true, events: [moved, finish(check ? "checkmate" : "no_moves", seat)] };
    }
    const repeated = repetition(state.history, positionKey(next, opponent), seat, check);
    if (repeated) return { ok: true, events: [moved, repeated] };
    if (state.moveCount + 1 >= moveLimit && !check) {
      return { ok: true, events: [moved, finish("move_limit", null)] };
    }
    return {
      ok: true,
      events: [
        moved,
        { type: "turnStarted", turn: { seat: opponent, number: state.turn.number + 1 } },
      ],
    };
  },
  withdraw: (state, seat, reason) => (state.outcome === null ? [finish(reason, 1 - seat)] : []),
  expire: () => [],
  apply(state, event) {
    switch (event.type) {
      case "turnStarted":
        return {
          ...state,
          turn: event.turn,
          history: [
            ...state.history,
            {
              key: positionKey(state, event.turn.seat),
              check: state.lastMove?.check ?? false,
            },
          ],
        };
      case "moved": {
        const { seat, move, check } = event;
        return {
          ...state,
          ...play(state, seat, move),
          turn: null,
          moveCount: state.moveCount + 1,
          lastMove: { seat, move, check },
        };
      }
      case "finished":
        return { ...state, turn: null, endReason: event.reason, outcome: event.outcome };
      default:
        throw new Error("未知の将棋の出来事です");
    }
  },
  turns: (state) => (state.turn === null ? [] : [state.turn]),
  deadline: () => null,
  outcome: (state) => state.outcome,
  view: ({ board, hands, turn, moveCount, lastMove, endReason, outcome }) => ({
    board,
    hands,
    turn,
    moveCount,
    lastMove,
    endReason,
    outcome,
  }),
};
