import type { Context, Game, Seat, Side, Turn, WithdrawReason } from "../src/index.ts";

interface Settings {
  readonly rounds: number;
  readonly turnMs: number;
}

type Action = "stay" | "fold";
type Cards = Readonly<Partial<Record<Seat, number>>>;

interface Showdown {
  readonly cards: Cards;
  readonly winner: Seat | null;
  readonly points: number;
}

interface State {
  readonly settings: Settings;
  readonly remaining: readonly Seat[];
  readonly withdrawn: readonly Seat[];
  readonly cards: Cards;
  readonly choices: Readonly<Partial<Record<Seat, Action>>>;
  readonly scores: readonly number[];
  readonly history: readonly Showdown[];
  readonly turn: Turn | null;
  readonly deadline: number | null;
  readonly outcome: readonly Side[] | null;
}

interface View {
  readonly card: number | null;
  readonly choice: Action | null;
  readonly scores: readonly number[];
  readonly history: readonly Showdown[];
  readonly turn: Turn | null;
  readonly outcome: readonly Side[] | null;
}

type Event =
  | {
      readonly type: "dealt";
      readonly cards: Cards;
      readonly turn: Turn;
      readonly deadline: number;
    }
  | { readonly type: "chose"; readonly seat: Seat; readonly action: Action }
  | { readonly type: "withdrew"; readonly seat: Seat; readonly reason: WithdrawReason }
  | { readonly type: "waiting"; readonly turn: Turn; readonly deadline: number }
  | ({ readonly type: "revealed" } & Showdown)
  | { readonly type: "finished"; readonly outcome: readonly Side[] };

interface Types {
  settings: Settings;
  action: Action;
  event: Event;
  state: State;
  view: View;
}

function deal(state: State, number: number, { now, random }: Context): Event {
  const deck = Array.from({ length: 13 }, (_, index) => index + 1);
  const cards = Object.fromEntries(
    state.remaining.map((seat) => [seat, deck.splice(Math.floor(random() * deck.length), 1)[0]]),
  );
  return {
    type: "dealt",
    cards,
    turn: { seat: state.remaining[0], number },
    deadline: now + state.settings.turnMs,
  };
}

function finish(state: State): Event {
  return {
    type: "finished",
    outcome: [
      ...state.remaining.map((seat) => ({
        seats: [seat],
        rank:
          1 + state.remaining.filter((other) => state.scores[other] > state.scores[seat]).length,
      })),
      ...state.withdrawn.map((seat) => ({ seats: [seat], rank: state.remaining.length + 1 })),
    ],
  };
}

function apply(state: State, event: Event): State {
  switch (event.type) {
    case "dealt":
      return {
        ...state,
        cards: event.cards,
        choices: {},
        turn: event.turn,
        deadline: event.deadline,
      };
    case "chose":
      return { ...state, choices: { ...state.choices, [event.seat]: event.action } };
    case "withdrew":
      return {
        ...state,
        remaining: state.remaining.filter((seat) => seat !== event.seat),
        withdrawn: [...state.withdrawn, event.seat],
      };
    case "waiting":
      return { ...state, turn: event.turn, deadline: event.deadline };
    case "revealed": {
      const { cards, winner, points } = event;
      return {
        ...state,
        history: [...state.history, { cards, winner, points }],
        scores: state.scores.map((score, seat) => (seat === winner ? score + points : score)),
      };
    }
    case "finished":
      return { ...state, turn: null, deadline: null, outcome: event.outcome };
    default:
      throw new Error("未知の出来事");
  }
}

export function createHighCard({ points }: { readonly points: number }): Game<Types> {
  function advance(state: State, event: Event, context: Context): readonly Event[] {
    const next = apply(state, event);
    if (next.remaining.length === 1) return [event, finish(next)];
    const turn = state.turn;
    if (turn === null) throw new Error("操作できる席がありません");
    const seat = next.remaining.find((candidate) => next.choices[candidate] === undefined);
    if (seat !== undefined) {
      if (event.type === "withdrew" && turn.seat === seat) return [event];
      return [
        event,
        {
          type: "waiting",
          turn: { seat, number: turn.number + 1 },
          deadline: context.now + state.settings.turnMs,
        },
      ];
    }
    const cards: Partial<Record<Seat, number>> = {};
    let winner = null;
    let highest = 0;
    for (const candidate of next.remaining) {
      const card = next.cards[candidate];
      if (next.choices[candidate] !== "stay" || card === undefined) continue;
      cards[candidate] = card;
      if (card > highest) {
        winner = candidate;
        highest = card;
      }
    }
    const revealed: Event = {
      type: "revealed",
      cards,
      winner,
      points: winner === null ? 0 : points,
    };
    const scored = apply(next, revealed);
    return [
      event,
      revealed,
      scored.history.length === state.settings.rounds
        ? finish(scored)
        : deal(scored, turn.number + 1, context),
    ];
  }

  return {
    parseSettings(input) {
      if (
        input === null ||
        typeof input !== "object" ||
        !("rounds" in input) ||
        !("turnMs" in input)
      )
        return null;
      const { rounds, turnMs } = input;
      return typeof rounds === "number" &&
        Number.isSafeInteger(rounds) &&
        rounds > 0 &&
        typeof turnMs === "number" &&
        Number.isSafeInteger(turnMs) &&
        turnMs > 0
        ? { rounds, turnMs }
        : null;
    },
    seatCounts: () => [2, 3, 4, 5, 6],
    initialState: (settings, seatCount) => ({
      settings,
      remaining: Array.from({ length: seatCount }, (_, seat) => seat),
      withdrawn: [],
      cards: {},
      choices: {},
      scores: Array.from({ length: seatCount }, () => 0),
      history: [],
      turn: null,
      deadline: null,
      outcome: null,
    }),
    start: (state, context) => [deal(state, 1, context)],
    parseAction: (input) => (input === "stay" || input === "fold" ? input : null),
    decide: (state, seat, action, context) => ({
      ok: true,
      events: advance(state, { type: "chose", seat, action }, context),
    }),
    withdraw: (state, seat, reason, context) =>
      state.remaining.includes(seat)
        ? advance(state, { type: "withdrew", seat, reason }, context)
        : [],
    expire: (state, context) =>
      state.turn === null
        ? []
        : advance(state, { type: "chose", seat: state.turn.seat, action: "fold" }, context),
    apply,
    turns: (state) => (state.turn === null ? [] : [state.turn]),
    deadline: (state) => state.deadline,
    outcome: (state) => state.outcome,
    view: (state, viewer) => ({
      card: viewer === "spectator" ? null : (state.cards[viewer] ?? null),
      choice: viewer === "spectator" ? null : (state.choices[viewer] ?? null),
      turn: state.turn?.seat === viewer ? state.turn : null,
      scores: state.scores,
      history: state.history,
      outcome: state.outcome,
    }),
  };
}
