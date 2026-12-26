import {
  act,
  expire,
  replay,
  startMatch,
  withdraw,
  type ActRequest,
  type Context,
  type Step,
  type Viewer,
} from "@tetraboard/game-core";
import type { Snapshot } from "@tetraboard/protocol";
import { games, type RoomGame } from "./games.ts";
import { random } from "./random.ts";

interface MatchInfo {
  readonly game: string;
  readonly settings: unknown;
  readonly seatCount: number;
}

export function parseSettings(
  info: Pick<MatchInfo, "game" | "seatCount">,
  input: unknown,
): unknown {
  const game = games[info.game];
  const settings = game.parseSettings(input);
  return settings !== null && game.seatCounts(settings).includes(info.seatCount) ? settings : null;
}

type EventRow = {
  readonly seq: number;
  readonly at: number;
  readonly event: string;
};

export function createEventsTable(sql: SqlStorage): void {
  sql.exec(
    "CREATE TABLE events (seq INTEGER PRIMARY KEY, at INTEGER NOT NULL, event TEXT NOT NULL)",
  );
}

export function appendEvents(sql: SqlStorage, change: MatchChange): void {
  const { match, events } = change;
  for (const [index, event] of events.entries()) {
    const seq = match.seq - events.length + index + 1;
    sql.exec(
      "INSERT INTO events (seq, at, event) VALUES (?, ?, ?)",
      seq,
      match.at,
      JSON.stringify(event),
    );
  }
}

export interface MatchChange {
  readonly match: Match;
  readonly events: readonly unknown[];
}

export class Match {
  private constructor(
    private readonly game: RoomGame,
    private readonly state: unknown,
    readonly seq: number,
    readonly at: number,
  ) {}

  static start(info: MatchInfo, context: Context): MatchChange {
    const game = games[info.game];
    const { state, events } = startMatch(game, info.settings, info.seatCount, context);
    return {
      match: new Match(game, state, events.length, events.length > 0 ? context.now : 0),
      events,
    };
  }

  static load(sql: SqlStorage, info: MatchInfo): Match {
    const game = games[info.game];
    const rows = sql.exec<EventRow>("SELECT seq, at, event FROM events ORDER BY seq").toArray();
    const state = replay(game, {
      ...info,
      events: rows.map(({ event }) => JSON.parse(event) as unknown),
    });
    const last = rows.at(-1);
    return new Match(game, state, last?.seq ?? 0, last?.at ?? 0);
  }

  get deadline(): number | null {
    return this.game.deadline(this.state);
  }

  get ended(): boolean {
    return this.game.outcome(this.state) !== null;
  }

  #advance(step: Step, context: Context): MatchChange {
    return {
      match: new Match(
        this.game,
        step.state,
        this.seq + step.events.length,
        step.events.length > 0 ? context.now : this.at,
      ),
      events: step.events,
    };
  }

  act(request: ActRequest, context: Context): MatchChange | { readonly reason: string } {
    const result = act(this.game, this.state, request, context);
    return result.ok ? this.#advance(result, context) : result;
  }

  withdraw(
    seat: number,
    reason: "left" | "resigned" | "disconnected",
    context: Context,
    dueAt?: number,
  ): MatchChange {
    return this.#advance(withdraw(this.game, this.state, seat, reason, context, dueAt), context);
  }

  expire(context: Context): MatchChange {
    return this.#advance(expire(this.game, this.state, context), context);
  }

  snapshotTime(view: unknown, wallNow: number): number {
    return Math.max(wallNow, this.game.snapshotTimeFloor?.(view) ?? wallNow);
  }

  snapshot(viewer: Viewer): NonNullable<Snapshot["match"]> {
    return {
      view: this.game.view(this.state, viewer),
      outcome: this.game.outcome(this.state),
      turn: this.game.turns(this.state).find(({ seat }) => viewer === seat)?.number ?? null,
    };
  }
}

export function matchContext(match: Match | undefined, wallNow: number): Context {
  return { now: Math.max(wallNow, match?.at ?? 0), random };
}
