import { flippedBy, place, type Board, type Square } from "@tetraboard/flip-board";
import type { Game, Seat, Side, Turn, WithdrawReason } from "@tetraboard/game-core";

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
  readonly passed: readonly Seat[];
  readonly withdrawn: readonly Withdrawal[];
  readonly outcome: readonly Side[] | null;
}

export type Position = Pick<State, "board" | "withdrawn">;

export interface FourReversiTypes {
  settings: Settings;
  state: State;
  action: Action;
  event: Event;
  view: State;
}

const seats = [0, 1, 2, 3];
const opening = Array<Seat | null>(64).fill(null);
opening[19] = opening[28] = 0;
opening[35] = opening[44] = 1;
opening[27] = opening[34] = 2;
opening[29] = opening[36] = 3;

function stoneCounts(board: Board): number[] {
  const counts = seats.map(() => 0);
  for (const owner of board) {
    if (owner !== null) counts[owner]++;
  }
  return counts;
}

export function remainingSeats({ withdrawn }: Position): Seat[] {
  return seats.filter((seat) => !withdrawn.some((entry) => entry.seat === seat));
}

function eliminatesPlayer(
  board: Board,
  counts: readonly number[],
  opponents: readonly Seat[],
  flipped: readonly Square[],
): boolean {
  const losses = seats.map(() => 0);
  for (const square of flipped) {
    const owner = board[square];
    if (owner !== null) losses[owner]++;
  }
  return opponents.some((seat) => losses[seat] > 0 && losses[seat] === counts[seat]);
}

function* playableSquares(
  board: Board,
  seat: Seat,
  counts: readonly number[],
  active: readonly Seat[],
): Generator<Square> {
  const opponents = active.filter((other) => other !== seat);
  for (let square = 0; square < board.length; square++) {
    const flipped = flippedBy(board, seat, square);
    if (flipped.length > 0 && !eliminatesPlayer(board, counts, opponents, flipped)) {
      yield square;
    }
  }
}

export function legalMoves(position: Position, seat: Seat): readonly Square[] {
  const active = remainingSeats(position);
  const { board } = position;
  return active.includes(seat) ? [...playableSquares(board, seat, stoneCounts(board), active)] : [];
}

function finished(position: Position, active: readonly Seat[], counts: readonly number[]): Event {
  const outcome = active.map((seat) => ({
    seats: [seat],
    rank: 1 + active.filter((other) => counts[other] > counts[seat]).length,
  }));
  outcome.push(
    ...position.withdrawn.map(({ seat }, index) => ({
      seats: [seat],
      rank: seats.length - index,
    })),
  );
  outcome.sort((a, b) => a.rank - b.rank || a.seats[0] - b.seats[0]);
  return { type: "finished", outcome };
}

function continuation(position: Position, previous: Turn): readonly Event[] {
  const { board } = position;
  const active = remainingSeats(position);
  const counts = stoneCounts(board);
  const passes: Event[] = [];
  for (let offset = 1; offset <= seats.length; offset++) {
    const seat = (previous.seat + offset) % seats.length;
    if (!active.includes(seat)) continue;
    if (!playableSquares(board, seat, counts, active).next().done) {
      return [...passes, { type: "turnStarted", turn: { seat, number: previous.number + 1 } }];
    }
    passes.push({ type: "passed", seat });
  }
  return [finished(position, active, counts)];
}

export const fourReversi: Game<FourReversiTypes> = {
  parseSettings: (input) => (input !== null && typeof input === "object" ? {} : null),
  seatCounts: () => [seats.length],
  initialState: () => ({
    board: opening,
    turn: null,
    lastMove: null,
    passed: [],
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
    const flipped = flippedBy(state.board, seat, square);
    if (flipped.length === 0) return { ok: false, reason: "illegal_move" };
    const opponents = remainingSeats(state).filter((other) => other !== seat);
    if (eliminatesPlayer(state.board, stoneCounts(state.board), opponents, flipped)) {
      return { ok: false, reason: "eliminates_player" };
    }
    if (state.turn === null) throw new Error("操作できる席がありません");

    const position = {
      board: place(state.board, seat, square, flipped),
      withdrawn: state.withdrawn,
    };
    return {
      ok: true,
      events: [{ type: "placed", seat, square, flipped }, ...continuation(position, state.turn)],
    };
  },
  withdraw(state, seat, reason) {
    if (state.withdrawn.some((entry) => entry.seat === seat)) return [];
    const event = { type: "withdrew", seat, reason } as const;
    const position = { board: state.board, withdrawn: [...state.withdrawn, { seat, reason }] };
    if (position.withdrawn.length === seats.length - 1) {
      return [event, finished(position, remainingSeats(position), stoneCounts(position.board))];
    }
    return state.turn?.seat === seat ? [event, ...continuation(position, state.turn)] : [event];
  },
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
          passed: [],
          turn: null,
        };
      }
      case "passed":
        return { ...state, passed: [...state.passed, event.seat] };
      case "withdrew": {
        const { seat, reason } = event;
        const withdrawn = [...state.withdrawn, { seat, reason }];
        return state.turn?.seat === seat
          ? { ...state, withdrawn, passed: [], turn: null }
          : { ...state, withdrawn };
      }
      case "finished":
        return { ...state, outcome: event.outcome, turn: null };
      default:
        throw new Error("未知の四人リバーシの出来事です");
    }
  },
  turns: (state) => (state.turn === null ? [] : [state.turn]),
  deadline: () => null,
  outcome: (state) => state.outcome,
  view: (state) => state,
};
