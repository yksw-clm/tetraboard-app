import type { Game, GameTypes, Seat, Turn } from "@tetraboard/game-core";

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

export interface ClockedEvent<T extends GameTypes> {
  readonly type: "game";
  readonly event: T["event"];
  /** この出来事と同時に変わった時計。null なら前のまま。 */
  readonly clock: Clock | null;
}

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

function sameTurn(a: Turn | undefined, b: Turn | undefined): boolean {
  return a?.seat === b?.seat && a?.number === b?.number;
}

function periodMs(settings: ClockSettings): number {
  return settings.type === "byoyomi" ? settings.periodMs : 0;
}

function turnDuration(settings: ClockSettings, remainingMs: number): number {
  return remainingMs + periodMs(settings);
}

/** 表示中の番が始まった時刻。時計が止まっていれば null。 */
export function clockTurnStartedAt(clock: ClockedView<GameTypes>["clock"]): number | null {
  if (clock.running === null) return null;
  const { seat, deadline } = clock.running;
  return deadline - turnDuration(clock.settings, clock.remainingMs[seat]);
}

export function withClock<T extends GameTypes>(game: Game<T>): Game<Clocked<T>> {
  function turns(state: T["state"]) {
    const open = game.turns(state);
    if (open.length > 1 || game.deadline(state) !== null) {
      throw new Error("持ち時間を使うには、番は同時に1席までで、ゲーム自体の期限を持てません");
    }
    return open;
  }

  function timedTurn(state: T["state"]): Turn | undefined {
    const [turn] = turns(state);
    return game.outcome(state) === null ? turn : undefined;
  }

  function advance(
    state: ClockedState<T>,
    events: readonly T["event"][],
    now: number,
    acted: boolean,
  ): readonly ClockedEvent<T>[] {
    const { settings, clock } = state;
    const { running } = clock;
    const previous = running === null ? undefined : timedTurn(state.game);
    let current = state.game;
    const scenes = events.map((event) => {
      current = game.apply(current, event);
      return { event, turn: timedTurn(current) };
    });

    const period = periodMs(settings);
    const incrementMs = acted && settings.type === "increment" ? settings.incrementMs : 0;
    const remainingMs = clock.remainingMs.map((ms, seat) =>
      seat === running?.seat ? Math.max(0, running.deadline - period - now) + incrementMs : ms,
    );
    const clockFor = (turn: Turn | undefined): Clock => {
      if (turn === undefined) return { remainingMs, running: null };
      const deadline = now + turnDuration(settings, remainingMs[turn.seat]);
      return { remainingMs, running: { seat: turn.seat, deadline } };
    };
    return scenes.map(({ event, turn }, index) => {
      const before = index === 0 ? previous : scenes[index - 1].turn;
      return { type: "game", event, clock: sameTurn(before, turn) ? null : clockFor(turn) };
    });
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
    start(state, context) {
      const events = game.start(state.game, context);
      if (events.length === 0) throw new Error("開始時に出来事が必要です");
      return advance(state, events, context.now, false);
    },
    parseAction: (input) => game.parseAction(input),
    decide(state, seat, action, context) {
      const decision = game.decide(state.game, seat, action, context);
      return decision.ok
        ? { ok: true, events: advance(state, decision.events, context.now, true) }
        : decision;
    },
    withdraw: (state, seat, reason, context) =>
      advance(state, game.withdraw(state.game, seat, reason, context), context.now, false),
    expire(state, context) {
      const { running } = state.clock;
      if (running === null) return [];
      return advance(
        state,
        game.withdraw(state.game, running.seat, "timeout", context),
        context.now,
        false,
      );
    },
    apply(state, event) {
      switch (event.type) {
        case "game":
          return {
            ...state,
            game: game.apply(state.game, event.event),
            clock: event.clock ?? state.clock,
          };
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
