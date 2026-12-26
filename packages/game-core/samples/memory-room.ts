import { assert } from "vitest";
import {
  act,
  expire,
  replay,
  startMatch,
  withdraw,
  type ActRequest,
  type ChooseAction,
  type Context,
  type Game,
  type GameTypes,
  type MatchRecord,
  type Seat,
  type Step,
  type Viewer,
  type WithdrawReason,
} from "../src/index.ts";

function freeze(value: unknown): void {
  if (value !== null && typeof value === "object" && !Object.isFrozen(value)) {
    Object.freeze(value);
    for (const child of Object.values(value)) freeze(child);
  }
}

export class MemoryRoom<T extends GameTypes> {
  constructor(
    private readonly game: Game<T>,
    private json: string,
  ) {}

  static start<T extends GameTypes>(
    game: Game<T>,
    settings: T["settings"],
    seatCount: number,
    context: Context,
  ): MemoryRoom<T> {
    freeze(settings);
    const step = startMatch(game, settings, seatCount, context);
    const room = new MemoryRoom(game, JSON.stringify({ settings, seatCount, events: [] }));
    room.save(step);
    return room;
  }

  get recordJson(): string {
    return this.json;
  }

  private record(json = this.json): MatchRecord<T> {
    const record: MatchRecord<T> = JSON.parse(json);
    freeze(record);
    return record;
  }

  private state(record = this.record()): T["state"] {
    let active = new Map<Seat, number>();
    const used = new Map<Seat, Set<number>>();
    const checkTurns = (state: T["state"]) => {
      const next = new Map(this.game.turns(state).map(({ seat, number }) => [seat, number]));
      for (const [seat, number] of next) {
        if (active.get(seat) === number) continue;
        const numbers = used.get(seat) ?? new Set<number>();
        if (numbers.has(number)) throw new Error(`席 ${seat} の番 ${number} が再利用されました`);
        numbers.add(number);
        used.set(seat, numbers);
      }
      active = next;
      return state;
    };
    const state = replay(
      {
        ...this.game,
        initialState: (settings, seatCount) =>
          checkTurns(this.game.initialState(settings, seatCount)),
        apply: (current, event) => checkTurns(this.game.apply(current, event)),
      },
      record,
    );
    freeze(state);
    return state;
  }

  private save(step: Step<T>): void {
    const record = this.record();
    const json = JSON.stringify({ ...record, events: [...record.events, ...step.events] });
    assert.deepEqual(this.state(this.record(json)), step.state);
    const outcome = this.game.outcome(step.state);
    if (outcome !== null) {
      assert.deepEqual(
        outcome.flatMap(({ seats }) => seats).toSorted((a, b) => a - b),
        Array.from({ length: record.seatCount }, (_, seat) => seat),
      );
      for (const { rank } of outcome) {
        assert.equal(rank, 1 + outcome.filter((side) => side.rank < rank).length);
      }
    }
    this.json = json;
  }

  turns() {
    return this.game.turns(this.state());
  }

  deadline() {
    return this.game.deadline(this.state());
  }

  outcome() {
    return this.game.outcome(this.state());
  }

  view(viewer: Viewer) {
    return this.game.view(this.state(), viewer);
  }

  expire(context: Context): void {
    this.save(expire(this.game, this.state(), context));
  }

  act(request: ActRequest, context: Context) {
    this.expire(context);
    const result = act(this.game, this.state(), request, context);
    if (result.ok) this.save(result);
    return result.ok ? { ok: true } : result;
  }

  withdraw(seat: Seat, reason: WithdrawReason, context: Context): void {
    this.expire(context);
    this.save(withdraw(this.game, this.state(), seat, reason, context));
  }

  cpu(seat: Seat, choose: ChooseAction<T>, context: Context) {
    this.expire(context);
    const turn = this.turns().find((open) => open.seat === seat);
    if (!turn) return null;
    const action = choose(this.view(seat), seat, context.random);
    if (action === null) return null;
    return this.act({ seat, turn: turn.number, action }, context);
  }
}

export function testContext(now = 0, values: readonly number[] = []): Context {
  let index = 0;
  return { now, random: () => values[index++] ?? 0 };
}
