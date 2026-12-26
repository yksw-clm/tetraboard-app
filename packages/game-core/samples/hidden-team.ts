import type { Context, Game, Seat, Side, WithdrawReason } from "../src/index.ts";

interface Settings {
  readonly hiders: number;
  readonly talkMs: number;
  readonly actMs: number;
}

type Action =
  | { readonly type: "say"; readonly text: string }
  | { readonly type: "vote" | "choose"; readonly target: Seat };

interface Message {
  readonly seat: Seat;
  readonly text: string;
  readonly audience: "all" | "hiders";
}

interface Vote {
  readonly seat: Seat;
  readonly target: Seat;
}

interface Phase {
  readonly kind: "talk" | "vote" | "night";
  readonly number: number;
  readonly deadline: number;
}

interface State {
  readonly settings: Settings;
  readonly alive: readonly Seat[];
  readonly hiders: readonly Seat[];
  readonly others: readonly Seat[];
  readonly messages: readonly Message[];
  readonly ballots: readonly (readonly Vote[])[];
  readonly votes: readonly Vote[];
  readonly phase: Phase | null;
  readonly outcome: readonly Side[] | null;
}

interface View {
  readonly alive: readonly Seat[];
  readonly phase: Phase["kind"] | null;
  readonly hiders: readonly Seat[];
  readonly messages: readonly Message[];
  readonly ballots: readonly (readonly Vote[])[];
  readonly ownVote: Seat | null;
  readonly outcome: readonly Side[] | null;
}

type Event =
  | {
      readonly type: "assigned";
      readonly hiders: readonly Seat[];
      readonly others: readonly Seat[];
    }
  | { readonly type: "phase"; readonly phase: Phase }
  | { readonly type: "said"; readonly message: Message }
  | { readonly type: "submitted"; readonly vote: Vote }
  | { readonly type: "published"; readonly votes: readonly Vote[] }
  | { readonly type: "eliminated"; readonly seat: Seat }
  | { readonly type: "withdrew"; readonly seat: Seat; readonly reason: WithdrawReason }
  | { readonly type: "finished"; readonly outcome: readonly Side[] };

interface Types {
  settings: Settings;
  action: Action;
  event: Event;
  state: State;
  view: View;
}

function apply(state: State, event: Event): State {
  switch (event.type) {
    case "assigned":
      return { ...state, hiders: event.hiders, others: event.others };
    case "phase":
      return { ...state, phase: event.phase, votes: [] };
    case "said":
      return { ...state, messages: [...state.messages, event.message] };
    case "submitted":
      return { ...state, votes: [...state.votes, event.vote] };
    case "published":
      return { ...state, ballots: [...state.ballots, event.votes] };
    case "eliminated":
    case "withdrew":
      return { ...state, alive: state.alive.filter((seat) => seat !== event.seat) };
    case "finished":
      return { ...state, phase: null, votes: [], outcome: event.outcome };
    default:
      throw new Error("未知の出来事");
  }
}

function enter(state: State, kind: Phase["kind"], now: number): Event {
  return {
    type: "phase",
    phase: {
      kind,
      number: (state.phase?.number ?? 0) + 1,
      deadline: now + (kind === "talk" ? state.settings.talkMs : state.settings.actMs),
    },
  };
}

function actors(state: State): readonly Seat[] {
  if (state.phase === null) return [];
  if (state.phase.kind === "talk") return state.alive;
  return state.alive.filter(
    (seat) =>
      (state.phase?.kind !== "night" || state.hiders.includes(seat)) &&
      !state.votes.some((vote) => vote.seat === seat),
  );
}

function finish(state: State): readonly Event[] {
  const hiders = state.alive.filter((seat) => state.hiders.includes(seat)).length;
  const others = state.alive.length - hiders;
  if (hiders > 0 && hiders < others) return [];
  return [
    {
      type: "finished",
      outcome:
        hiders === 0
          ? [
              { seats: state.others, rank: 1 },
              { seats: state.hiders, rank: 2 },
            ]
          : [
              { seats: state.hiders, rank: 1 },
              { seats: state.others, rank: 2 },
            ],
    },
  ];
}

function closePhase(state: State, context: Context): readonly Event[] {
  const kind = state.phase?.kind;
  if (kind === "talk") return [enter(state, "vote", context.now)];
  if (kind === undefined) return [];
  const events: Event[] = kind === "vote" ? [{ type: "published", votes: state.votes }] : [];
  const tally = new Map<Seat, number>();
  for (const { seat, target } of state.votes) {
    if (state.alive.includes(seat) && state.alive.includes(target)) {
      tally.set(target, (tally.get(target) ?? 0) + 1);
    }
  }
  const highest = Math.max(...tally.values());
  const tied = Array.from(tally)
    .filter(([, count]) => count === highest)
    .map(([seat]) => seat);
  const seat =
    tied.length === 1
      ? tied[0]
      : kind === "night" && tied.length > 1
        ? tied[Math.floor(context.random() * tied.length)]
        : undefined;
  let next = state;
  if (seat !== undefined) {
    const eliminated: Event = { type: "eliminated", seat };
    events.push(eliminated);
    next = apply(state, eliminated);
  }
  const ending = finish(next);
  if (ending.length > 0) return [...events, ...ending];
  return [...events, enter(state, kind === "vote" ? "night" : "talk", context.now)];
}

export const hiddenTeam: Game<Types> = {
  parseSettings(input) {
    if (
      input === null ||
      typeof input !== "object" ||
      !("hiders" in input) ||
      !("talkMs" in input) ||
      !("actMs" in input)
    )
      return null;
    const { hiders, talkMs, actMs } = input;
    return (hiders === 1 || hiders === 2 || hiders === 3) &&
      typeof talkMs === "number" &&
      Number.isSafeInteger(talkMs) &&
      talkMs > 0 &&
      typeof actMs === "number" &&
      Number.isSafeInteger(actMs) &&
      actMs > 0
      ? { hiders, talkMs, actMs }
      : null;
  },
  seatCounts: ({ hiders }) => {
    const minimum = hiders * 2 + 1;
    return Array.from({ length: 9 - minimum }, (_, index) => index + minimum);
  },
  initialState: (settings, seatCount) => ({
    settings,
    alive: Array.from({ length: seatCount }, (_, seat) => seat),
    hiders: [],
    others: [],
    messages: [],
    ballots: [],
    votes: [],
    phase: null,
    outcome: null,
  }),
  start(state, { now, random }) {
    const others = [...state.alive];
    const hiders = Array.from(
      { length: state.settings.hiders },
      () => others.splice(Math.floor(random() * others.length), 1)[0],
    ).toSorted((a, b) => a - b);
    return [{ type: "assigned", hiders, others }, enter(state, "talk", now)];
  },
  parseAction(input) {
    if (input === null || typeof input !== "object" || !("type" in input)) return null;
    if (
      input.type === "say" &&
      "text" in input &&
      typeof input.text === "string" &&
      input.text.trim()
    ) {
      return { type: "say", text: input.text };
    }
    if (
      (input.type === "vote" || input.type === "choose") &&
      "target" in input &&
      typeof input.target === "number" &&
      Number.isSafeInteger(input.target) &&
      input.target >= 0
    ) {
      return { type: input.type, target: input.target };
    }
    return null;
  },
  decide(state, seat, action, context) {
    const kind = state.phase?.kind;
    if (action.type === "say") {
      if (kind !== "talk" && kind !== "night") return { ok: false, reason: "cannot_speak" };
      return {
        ok: true,
        events: [
          {
            type: "said",
            message: { seat, text: action.text, audience: kind === "talk" ? "all" : "hiders" },
          },
        ],
      };
    }
    if (
      (action.type === "vote" && kind !== "vote") ||
      (action.type === "choose" && kind !== "night")
    ) {
      return { ok: false, reason: "wrong_phase" };
    }
    if (!state.alive.includes(action.target)) return { ok: false, reason: "invalid_target" };
    const event: Event = { type: "submitted", vote: { seat, target: action.target } };
    const next = apply(state, event);
    return {
      ok: true,
      events: actors(next).length === 0 ? [event, ...closePhase(next, context)] : [event],
    };
  },
  withdraw(state, seat, reason, context) {
    if (!state.alive.includes(seat)) return [];
    const event: Event = { type: "withdrew", seat, reason };
    const next = apply(state, event);
    if (state.phase?.kind !== "talk" && actors(next).length === 0) {
      return [event, ...closePhase(next, context)];
    }
    return [event, ...finish(next)];
  },
  expire: closePhase,
  apply,
  turns(state) {
    const phase = state.phase;
    return phase === null ? [] : actors(state).map((seat) => ({ seat, number: phase.number }));
  },
  deadline: (state) => state.phase?.deadline ?? null,
  outcome: (state) => state.outcome,
  view(state, viewer) {
    const eliminated = viewer !== "spectator" && !state.alive.includes(viewer);
    const knowsHiders = eliminated || (viewer !== "spectator" && state.hiders.includes(viewer));
    return {
      alive: state.alive,
      phase: state.phase?.kind ?? null,
      hiders: knowsHiders || state.outcome !== null ? state.hiders : [],
      messages: state.messages.filter(({ audience }) => audience === "all" || knowsHiders),
      ballots: state.ballots,
      ownVote: state.votes.find(({ seat }) => seat === viewer)?.target ?? null,
      outcome: state.outcome,
    };
  },
};
