import type { Game, Seat, Side, Turn, WithdrawReason } from "@tetraboard/game-core";
import { emptyBoard, place, runsThrough, type Board, type Square } from "@tetraboard/line-board";

export type Settings = Readonly<Record<string, never>>;

export interface Action {
  readonly square: Square;
}

interface Move {
  readonly seat: Seat;
  readonly square: Square;
}

interface Completion {
  readonly seat: Seat;
  readonly lines: readonly (readonly Square[])[];
}

interface Withdrawal {
  readonly seat: Seat;
  readonly reason: WithdrawReason;
}

export type Event =
  | { readonly type: "turnStarted"; readonly turn: Turn }
  | ({ readonly type: "placed"; readonly lines: Completion["lines"] } & Move)
  | ({ readonly type: "withdrew" } & Withdrawal)
  | { readonly type: "finished"; readonly outcome: readonly Side[] };

export interface State {
  readonly board: Board;
  readonly turn: Turn | null;
  readonly lastMove: Move | null;
  readonly completed: readonly Completion[];
  readonly withdrawn: readonly Withdrawal[];
  readonly outcome: readonly Side[] | null;
}

export interface FourGomokuTypes {
  settings: Settings;
  state: State;
  action: Action;
  event: Event;
  view: State;
}

const seats = [0, 1, 2, 3];

type Position = Pick<State, "completed" | "withdrawn">;

function remainingSeats({ completed, withdrawn }: Position): readonly Seat[] {
  return seats.filter(
    (seat) =>
      !completed.some((entry) => entry.seat === seat) &&
      !withdrawn.some((entry) => entry.seat === seat),
  );
}

function finished({ completed, withdrawn }: Position, active: readonly Seat[]): Event {
  const outcome = [
    ...completed.map(({ seat }, index) => ({ seats: [seat], rank: index + 1 })),
    ...active.map((seat) => ({ seats: [seat], rank: completed.length + 1 })),
    ...withdrawn.map(({ seat }, index) => ({ seats: [seat], rank: seats.length - index })),
  ];
  return {
    type: "finished",
    outcome: outcome.toSorted((a, b) => a.rank - b.rank || a.seats[0] - b.seats[0]),
  };
}

function nextTurn(active: readonly Seat[], previous: Turn): Event {
  const seat = active.find((candidate) => candidate > previous.seat) ?? active[0];
  return { type: "turnStarted", turn: { seat, number: previous.number + 1 } };
}

export const fourGomoku: Game<FourGomokuTypes> = {
  parseSettings: (input) => (input !== null && typeof input === "object" ? {} : null),
  seatCounts: () => [seats.length],
  initialState: () => ({
    board: emptyBoard,
    turn: null,
    lastMove: null,
    completed: [],
    withdrawn: [],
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
    if (state.turn === null) throw new Error("操作できる席がありません");

    const board = place(state.board, seat, square);
    const lines = runsThrough(board, square)
      .map(({ squares }) => squares)
      .filter(({ length }) => length >= 5);
    const position = {
      completed: lines.length > 0 ? [...state.completed, { seat, lines }] : state.completed,
      withdrawn: state.withdrawn,
    };
    const active = remainingSeats(position);
    const next =
      active.length <= 1 || !board.includes(null)
        ? finished(position, active)
        : nextTurn(active, state.turn);
    return { ok: true, events: [{ type: "placed", seat, square, lines }, next] };
  },
  withdraw(state, seat, reason) {
    if (!remainingSeats(state).includes(seat)) return [];
    const event = { type: "withdrew", seat, reason } as const;
    const position = {
      completed: state.completed,
      withdrawn: [...state.withdrawn, { seat, reason }],
    };
    const active = remainingSeats(position);
    if (active.length <= 1) return [event, finished(position, active)];
    return state.turn?.seat === seat ? [event, nextTurn(active, state.turn)] : [event];
  },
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
          lastMove: { seat, square },
          completed: lines.length > 0 ? [...state.completed, { seat, lines }] : state.completed,
          turn: null,
        };
      }
      case "withdrew":
        return {
          ...state,
          withdrawn: [...state.withdrawn, { seat: event.seat, reason: event.reason }],
          turn: state.turn?.seat === event.seat ? null : state.turn,
        };
      case "finished":
        return { ...state, outcome: event.outcome, turn: null };
      default:
        throw new Error("未知の四人五目並べの出来事です");
    }
  },
  turns: (state) => (state.turn === null ? [] : [state.turn]),
  deadline: () => null,
  outcome: (state) => state.outcome,
  view: (state) => state,
};
