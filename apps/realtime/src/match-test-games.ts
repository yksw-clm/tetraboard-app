import type { Game, Side, Turn, WithdrawReason } from "@tetraboard/game-core";

type Choice = { readonly seat: number; readonly value: string };
type Event =
  | { readonly type: "start"; readonly deadline: number }
  | { readonly type: "choose"; readonly choice: Choice }
  | { readonly type: "withdraw"; readonly seat: number; readonly reason: WithdrawReason };

interface State {
  readonly seats: number;
  readonly deadline: number | null;
  readonly choices: readonly Choice[];
  readonly removed: readonly number[];
}

interface Types {
  settings: object;
  state: State;
  action: string;
  event: Event;
  view: unknown;
}

function turns(state: State): Turn[] {
  return Array.from({ length: state.seats }, (_, seat) => seat)
    .filter(
      (seat) =>
        !state.removed.includes(seat) && !state.choices.some((choice) => choice.seat === seat),
    )
    .map((seat) => ({ seat, number: 1 }));
}

function outcome(state: State): Side[] | null {
  if (turns(state).length > 0 && state.removed.length < state.seats - 1) return null;
  return Array.from({ length: state.seats }, (_, seat) => ({
    seats: [seat],
    rank: state.removed.includes(seat) ? 2 : 1,
  }));
}

export const secretGame: Game<Types> = {
  parseSettings: () => ({}),
  seatCounts: () => [2, 3],
  initialState: (_, seats) => ({ seats, deadline: null, choices: [], removed: [] }),
  start: (_, { now }) => [{ type: "start", deadline: now + 60_000 }],
  parseAction: (input) => (typeof input === "string" ? input : null),
  decide: (_, seat, value) => ({ ok: true, events: [{ type: "choose", choice: { seat, value } }] }),
  withdraw: (_, seat, reason) => [{ type: "withdraw", seat, reason }],
  expire: (state) =>
    turns(state).map(({ seat }) => ({ type: "withdraw", seat, reason: "timeout" })),
  apply(state, event) {
    switch (event.type) {
      case "start":
        return { ...state, deadline: event.deadline };
      case "choose":
        return { ...state, choices: [...state.choices, event.choice] };
      case "withdraw":
        return { ...state, removed: [...state.removed, event.seat] };
    }
  },
  turns: (state) => (outcome(state) === null ? turns(state) : []),
  deadline: (state) => (outcome(state) === null ? state.deadline : null),
  outcome,
  view: (state, viewer) => ({
    choice: state.choices.find(({ seat }) => seat === viewer)?.value ?? null,
    deadline: outcome(state) === null ? state.deadline : null,
    outcome: outcome(state),
  }),
};
