import type { Game, GameTypes, Seat } from "@tetraboard/game-core";

/**
 * 時間はすべてミリ秒。
 * incrementMs が 0 なら持ち時間だけ、byoyomi の mainMs が 0 なら1手ごとの制限になる。
 */
export type ClockSettings =
  | { readonly type: "increment"; readonly mainMs: number; readonly incrementMs: number }
  | { readonly type: "byoyomi"; readonly mainMs: number; readonly periodMs: number };

export interface Clock {
  /** 動いている席は番が始まったときの残り。秒読みは含まない。 */
  readonly remainingMs: readonly number[];
  readonly running: { readonly seat: Seat; readonly deadline: number } | null;
}

export interface ClockedSettings<T extends GameTypes> {
  readonly clock: ClockSettings;
  readonly game: T["settings"];
}

export type ClockedEvent<T extends GameTypes> =
  | { readonly type: "game"; readonly event: T["event"] }
  | { readonly type: "clock"; readonly clock: Clock };

export interface ClockedState<T extends GameTypes> {
  readonly settings: ClockSettings;
  readonly clock: Clock;
  readonly game: T["state"];
}

export interface ClockedView<T extends GameTypes> {
  readonly clock: Clock & { readonly settings: ClockSettings };
  readonly game: T["view"];
}

export interface Clocked<T extends GameTypes> {
  settings: ClockedSettings<T>;
  state: ClockedState<T>;
  action: T["action"];
  event: ClockedEvent<T>;
  view: ClockedView<T>;
}

function validMs(value: unknown, min: number): value is number {
  // 実質無制限の設定を防ぐため、24時間を上限とする。
  return (
    typeof value === "number" && Number.isInteger(value) && value >= min && value <= 86_400_000
  );
}

function parseClock(input: unknown): ClockSettings | null {
  if (input === null || typeof input !== "object" || !("type" in input) || !("mainMs" in input)) {
    return null;
  }
  const { type, mainMs } = input;
  if (
    type === "increment" &&
    validMs(mainMs, 1000) &&
    "incrementMs" in input &&
    validMs(input.incrementMs, 0)
  ) {
    return { type, mainMs, incrementMs: input.incrementMs };
  }
  if (
    type === "byoyomi" &&
    validMs(mainMs, 0) &&
    "periodMs" in input &&
    validMs(input.periodMs, 1000)
  ) {
    return { type, mainMs, periodMs: input.periodMs };
  }
  return null;
}

export function withClock<T extends GameTypes>(game: Game<T>): Game<Clocked<T>> {
  function turns(state: T["state"]) {
    const open = game.turns(state);
    if (open.length > 1 || game.deadline(state) !== null) {
      throw new Error("持ち時間を使うには、番は同時に1席までで、ゲーム自体の期限を持てません");
    }
    return open;
  }

  function advance(
    state: ClockedState<T>,
    events: readonly T["event"][],
    now: number,
    cause: "start" | "action" | "withdraw",
  ): readonly ClockedEvent<T>[] {
    const [previous] = turns(state.game);
    const nextState = events.reduce<T["state"]>(
      (current, event) => game.apply(current, event),
      state.game,
    );
    const [next] = turns(nextState);
    const wrapped = events.map<ClockedEvent<T>>((event) => ({ type: "game", event }));
    if (
      previous?.seat === next?.seat &&
      previous?.number === next?.number &&
      (cause !== "start" || next === undefined)
    ) {
      return wrapped;
    }

    const periodMs = state.settings.type === "byoyomi" ? state.settings.periodMs : 0;
    const incrementMs =
      cause === "action" && state.settings.type === "increment" ? state.settings.incrementMs : 0;
    const remainingMs = [...state.clock.remainingMs];
    const { running } = state.clock;
    if (running !== null) {
      remainingMs[running.seat] = Math.max(0, running.deadline - periodMs - now) + incrementMs;
    }
    const clock = {
      remainingMs,
      running: next ? { seat: next.seat, deadline: now + remainingMs[next.seat] + periodMs } : null,
    };
    return [...wrapped, { type: "clock", clock }];
  }

  return {
    parseSettings(input) {
      if (
        input === null ||
        typeof input !== "object" ||
        !("clock" in input) ||
        !("game" in input)
      ) {
        return null;
      }
      const clock = parseClock(input.clock);
      if (clock === null) return null;
      const settings = game.parseSettings(input.game);
      return settings === null ? null : { clock, game: settings };
    },
    seatCounts: (settings) => game.seatCounts(settings.game),
    initialState(settings, seatCount) {
      return {
        settings: settings.clock,
        clock: {
          remainingMs: Array.from({ length: seatCount }, () => settings.clock.mainMs),
          running: null,
        },
        game: game.initialState(settings.game, seatCount),
      };
    },
    start: (state, context) =>
      advance(state, game.start(state.game, context), context.now, "start"),
    parseAction: (input) => game.parseAction(input),
    decide(state, seat, action, context) {
      const decision = game.decide(state.game, seat, action, context);
      return decision.ok
        ? { ok: true, events: advance(state, decision.events, context.now, "action") }
        : decision;
    },
    withdraw: (state, seat, reason, context) =>
      advance(state, game.withdraw(state.game, seat, reason, context), context.now, "withdraw"),
    expire(state, context) {
      const { running } = state.clock;
      if (running === null) return [];
      return advance(
        state,
        game.withdraw(state.game, running.seat, "timeout", context),
        context.now,
        "withdraw",
      );
    },
    apply(state, event) {
      switch (event.type) {
        case "game":
          return { ...state, game: game.apply(state.game, event.event) };
        case "clock":
          return { ...state, clock: event.clock };
        default:
          throw new Error("未知の持ち時間つき対局の出来事です");
      }
    },
    turns: (state) => turns(state.game),
    deadline: (state) => state.clock.running?.deadline ?? null,
    outcome: (state) => game.outcome(state.game),
    view: (state, viewer) => ({
      clock: { ...state.clock, settings: state.settings },
      game: game.view(state.game, viewer),
    }),
  };
}
