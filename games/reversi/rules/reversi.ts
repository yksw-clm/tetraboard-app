import { flippedBy, place } from "@tetraboard/flip-board";
import type { Game, Seat, Side, Turn, WithdrawReason } from "@tetraboard/game-core";
import { initialBoard, legalMoves, type Board, type Square } from "./board.ts";

export type Settings = Readonly<Record<string, never>>;

export interface Action {
  readonly square: Square;
}

interface Move {
  readonly seat: Seat;
  readonly square: Square;
  readonly flipped: readonly Square[];
}

interface Withdrawal {
  readonly seat: Seat;
  readonly reason: WithdrawReason;
}

export type Event =
  | { readonly type: "turnStarted"; readonly turn: Turn }
  | ({ readonly type: "placed" } & Move)
  | { readonly type: "passed"; readonly seat: Seat }
  | ({ readonly type: "withdrew" } & Withdrawal)
  | { readonly type: "finished"; readonly outcome: readonly Side[] };

export interface State {
  readonly board: Board;
  readonly turn: Turn | null;
  readonly lastMove: Move | null;
  readonly passed: Seat | null;
  readonly withdrawn: Withdrawal | null;
  readonly outcome: readonly Side[] | null;
}

export interface ReversiTypes {
  settings: Settings;
  state: State;
  action: Action;
  event: Event;
  view: State;
}

function ranked(first: Seat, second: Seat, tied = false): readonly Side[] {
  return [
    { seats: [first], rank: 1 },
    { seats: [second], rank: tied ? 1 : 2 },
  ];
}

function finalRanking(board: Board): readonly Side[] {
  let black = 0;
  let white = 0;
  for (const seat of board) {
    if (seat === 0) black++;
    if (seat === 1) white++;
  }
  return black >= white ? ranked(0, 1, black === white) : ranked(1, 0);
}

export const reversi: Game<ReversiTypes> = {
  parseSettings: (input) => (input !== null && typeof input === "object" ? {} : null),
  seatCounts: () => [2],
  initialState: () => ({
    board: initialBoard,
    turn: null,
    lastMove: null,
    passed: null,
    withdrawn: null,
    outcome: null,
  }),
  start: () => [{ type: "turnStarted", turn: { seat: 0, number: 1 } }],
  parseAction(input) {
    if (input === null || typeof input !== "object" || !("square" in input)) return null;
    const { square } = input;
    return typeof square === "number" && Number.isInteger(square) ? { square } : null;
  },
  decide(state, seat, { square }) {
    const flipped = flippedBy(state.board, seat, square);
    if (flipped.length === 0) return { ok: false, reason: "illegal_move" };
    if (state.turn === null) throw new Error("操作できる席がありません");

    const events: Event[] = [{ type: "placed", seat, square, flipped }];
    const board = place(state.board, seat, square, flipped);
    const opponent = 1 - seat;
    const number = state.turn.number + 1;
    if (legalMoves(board, opponent).length > 0) {
      events.push({ type: "turnStarted", turn: { seat: opponent, number } });
    } else if (legalMoves(board, seat).length > 0) {
      events.push(
        { type: "passed", seat: opponent },
        { type: "turnStarted", turn: { seat, number } },
      );
    } else {
      events.push({ type: "finished", outcome: finalRanking(board) });
    }
    return { ok: true, events };
  },
  withdraw: (state, seat, reason) =>
    state.withdrawn?.seat === seat
      ? []
      : [
          { type: "withdrew", seat, reason },
          { type: "finished", outcome: ranked(1 - seat, seat) },
        ],
  expire: () => [],
  apply(state, event) {
    switch (event.type) {
      case "turnStarted":
        return { ...state, turn: event.turn };
      case "placed": {
        const { seat, square, flipped } = event;
        return {
          ...state,
          board: place(state.board, seat, square, flipped),
          lastMove: { seat, square, flipped },
          passed: null,
          turn: null,
        };
      }
      case "passed":
        return { ...state, passed: event.seat };
      case "withdrew":
        return { ...state, withdrawn: { seat: event.seat, reason: event.reason }, turn: null };
      case "finished":
        return { ...state, outcome: event.outcome, turn: null };
      default:
        throw new Error("未知のリバーシの出来事です");
    }
  },
  turns: (state) => (state.turn === null ? [] : [state.turn]),
  deadline: () => null,
  outcome: (state) => state.outcome,
  view: (state) => state,
};
