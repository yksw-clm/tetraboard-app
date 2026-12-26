import type { Game, Seat, Side, Turn, WithdrawReason } from "../src/index.ts";

interface Settings {
  readonly stones: number;
}

interface State {
  readonly settings: Settings;
  readonly stones: number;
  readonly turn: Turn | null;
  readonly remaining: readonly Seat[];
  readonly eliminated: readonly Seat[];
  readonly outcome: readonly Side[] | null;
}

type Cause =
  | { readonly type: "advanced" }
  | { readonly type: "withdrew"; readonly reason: WithdrawReason };

type Event =
  | { readonly type: "started"; readonly turn: Turn }
  | (Cause & {
      readonly stones: number;
      readonly turn: Turn | null;
      readonly eliminated: Seat | null;
      readonly outcome: readonly Side[] | null;
    });

interface Types {
  settings: Settings;
  state: State;
  action: number;
  event: Event;
  view: State;
}

function advance(state: State, cause: Cause, stones: number, eliminated: Seat | null): Event {
  const previous = state.turn;
  if (previous === null) throw new Error("操作できる席がありません");
  const remaining = state.remaining.filter((seat) => seat !== eliminated);
  const outcome =
    remaining.length === 1
      ? [
          ...remaining,
          ...[...state.eliminated, eliminated].filter((seat) => seat !== null).toReversed(),
        ].map((seat, index) => ({ seats: [seat], rank: index + 1 }))
      : null;
  let turn = null;
  if (outcome === null) {
    const keepTurn =
      cause.type === "withdrew"
        ? eliminated !== previous.seat
        : eliminated === null && state.stones - stones === 1;
    turn =
      keepTurn && cause.type === "withdrew"
        ? previous
        : {
            seat: keepTurn
              ? previous.seat
              : (remaining.find((seat) => seat > previous.seat) ?? remaining[0]),
            number: previous.number + 1,
          };
  }
  return { ...cause, stones, eliminated, turn, outcome };
}

export const lastStone: Game<Types> = {
  parseSettings(input) {
    if (input === null || typeof input !== "object" || !("stones" in input)) return null;
    const { stones } = input;
    return typeof stones === "number" && Number.isSafeInteger(stones) && stones > 0
      ? { stones }
      : null;
  },
  seatCounts: () => [2, 3, 4],
  initialState: (settings, seatCount) => ({
    settings,
    stones: settings.stones,
    turn: null,
    remaining: Array.from({ length: seatCount }, (_, seat) => seat),
    eliminated: [],
    outcome: null,
  }),
  start: (state, { random }) => [
    { type: "started", turn: { seat: Math.floor(random() * state.remaining.length), number: 1 } },
  ],
  parseAction: (input) => (input === 1 || input === 2 || input === 3 ? input : null),
  decide(state, seat, action) {
    if (action > state.stones) return { ok: false, reason: "too_many_stones" };
    const left = state.stones - action;
    return {
      ok: true,
      events: [
        advance(
          state,
          { type: "advanced" },
          left || state.settings.stones,
          left === 0 ? seat : null,
        ),
      ],
    };
  },
  withdraw: (state, seat, reason) =>
    state.remaining.includes(seat)
      ? [advance(state, { type: "withdrew", reason }, state.stones, seat)]
      : [],
  expire: () => [],
  apply(state, event) {
    switch (event.type) {
      case "started":
        return { ...state, turn: event.turn };
      case "advanced":
      case "withdrew":
        return {
          ...state,
          stones: event.stones,
          turn: event.turn,
          outcome: event.outcome,
          remaining: state.remaining.filter((seat) => seat !== event.eliminated),
          eliminated:
            event.eliminated === null ? state.eliminated : [...state.eliminated, event.eliminated],
        };
      default:
        throw new Error("未知の出来事");
    }
  },
  turns: (state) => (state.turn === null ? [] : [state.turn]),
  deadline: () => null,
  outcome: (state) => state.outcome,
  view: (state) => state,
};
