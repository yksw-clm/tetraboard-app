import type { Game, Seat, Side, Turn, WithdrawReason } from "@tetraboard/game-core";
import { emptyBoard, place, runsThrough, type Board, type Square } from "@tetraboard/line-board";
import { forbiddenReasons } from "./forbidden.ts";
import { isExactFive } from "./line.ts";

export type Settings = Readonly<Record<string, never>>;

export interface Action {
  readonly square: Square;
}

interface Move {
  readonly seat: Seat;
  readonly square: Square;
  readonly lines: readonly (readonly Square[])[];
}

interface Withdrawal {
  readonly seat: Seat;
  readonly reason: WithdrawReason;
}

export type Event =
  | { readonly type: "turnStarted"; readonly turn: Turn }
  | ({ readonly type: "placed" } & Move)
  | ({ readonly type: "withdrew" } & Withdrawal)
  | { readonly type: "finished"; readonly outcome: readonly Side[] };

export interface State {
  readonly board: Board;
  readonly turn: Turn | null;
  readonly lastMove: Move | null;
  readonly withdrawn: Withdrawal | null;
  readonly outcome: readonly Side[] | null;
}

export interface GomokuTypes {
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

export const gomoku: Game<GomokuTypes> = {
  parseSettings: (input) => (input !== null && typeof input === "object" ? {} : null),
  seatCounts: () => [2],
  initialState: () => ({
    board: emptyBoard,
    turn: null,
    lastMove: null,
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
    if (state.board[square] !== null) return { ok: false, reason: "illegal_move" };
    if (seat === 0 && forbiddenReasons(state.board, square).length > 0) {
      return { ok: false, reason: "forbidden_move" };
    }
    if (state.turn === null) throw new Error("操作できる席がありません");

    const board = place(state.board, seat, square);
    const lines = runsThrough(board, square)
      .map(({ squares }) => squares)
      .filter((squares) => (seat === 0 ? isExactFive(squares) : squares.length >= 5));
    const events: Event[] = [{ type: "placed", seat, square, lines }];
    const opponent = 1 - seat;
    if (lines.length > 0) {
      events.push({ type: "finished", outcome: ranked(seat, opponent) });
    } else if (!board.includes(null)) {
      events.push({ type: "finished", outcome: ranked(0, 1, true) });
    } else if (
      opponent === 0 &&
      !board.some((stone, point) => stone === null && forbiddenReasons(board, point).length === 0)
    ) {
      events.push({ type: "finished", outcome: ranked(1, 0) });
    } else {
      events.push({ type: "turnStarted", turn: { seat: opponent, number: state.turn.number + 1 } });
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
        const { seat, square, lines } = event;
        return {
          ...state,
          board: place(state.board, seat, square),
          lastMove: { seat, square, lines },
          turn: null,
        };
      }
      case "withdrew":
        return { ...state, withdrawn: { seat: event.seat, reason: event.reason }, turn: null };
      case "finished":
        return { ...state, outcome: event.outcome, turn: null };
      default:
        throw new Error("未知の五目並べの出来事です");
    }
  },
  turns: (state) => (state.turn === null ? [] : [state.turn]),
  deadline: () => null,
  outcome: (state) => state.outcome,
  view: (state) => state,
};
