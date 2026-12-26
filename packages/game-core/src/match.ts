import type { Context, Game, GameTypes, Seat, WithdrawReason } from "./game.ts";

export interface MatchRecord<T extends GameTypes = GameTypes> {
  readonly settings: T["settings"];
  readonly seatCount: number;
  readonly events: readonly T["event"][];
}

export interface Step<T extends GameTypes = GameTypes> {
  readonly events: readonly T["event"][];
  readonly state: T["state"];
}

export type ActResult<T extends GameTypes = GameTypes> =
  | ({ readonly ok: true } & Step<T>)
  | { readonly ok: false; readonly reason: string };

export interface ActRequest {
  readonly seat: Seat;
  readonly turn: number;
  readonly action: unknown;
}

export function startMatch<T extends GameTypes>(
  game: Game<T>,
  settings: T["settings"],
  seatCount: number,
  context: Context,
): Step<T> {
  if (!game.seatCounts(settings).includes(seatCount)) {
    throw new Error(`この設定では ${seatCount} 席で始められません`);
  }
  const state = game.initialState(throughJson(settings), seatCount);
  return advance(game, state, game.start(state, context), context);
}

export function act<T extends GameTypes>(
  game: Game<T>,
  state: T["state"],
  request: ActRequest,
  context: Context,
): ActResult<T> {
  // 呼び忘れを黙って通すと、期限後の操作を受け付けてしまう。
  assertNotExpired(game, state, context);
  const { seat, turn } = request;
  if (!game.turns(state).some((open) => open.seat === seat && open.number === turn)) {
    return { ok: false, reason: "not_your_turn" };
  }
  const action = game.parseAction(request.action);
  if (action === null) return { ok: false, reason: "invalid_action" };
  const decision = game.decide(state, seat, action, context);
  if (!decision.ok) return decision;
  return { ok: true, ...advance(game, state, decision.events, context) };
}

export function withdraw<T extends GameTypes>(
  game: Game<T>,
  state: T["state"],
  seat: Seat,
  reason: Exclude<WithdrawReason, "timeout">,
  context: Context,
  dueAt = context.now,
): Step<T> {
  assertNotExpired(game, state, { ...context, now: dueAt });
  if (game.outcome(state) !== null) return { events: [], state };
  // 番が変わらず期限が残った場合は、続く expire で処理できる。
  const deadline = game.deadline(state);
  return advance(game, state, game.withdraw(state, seat, reason, context), context, deadline);
}

export function expire<T extends GameTypes>(
  game: Game<T>,
  state: T["state"],
  context: Context,
): Step<T> {
  if (!isExpired(game, state, context)) return { events: [], state };
  return advance(game, state, game.expire(state, context), context);
}

export function replay<T extends GameTypes>(game: Game<T>, record: MatchRecord<T>): T["state"] {
  return applyAll(game, game.initialState(record.settings, record.seatCount), record.events);
}

function advance<T extends GameTypes>(
  game: Game<T>,
  state: T["state"],
  decided: readonly T["event"][],
  context: Context,
  previousDeadline: number | null = null,
): Step<T> {
  const events = throughJson(decided);
  const next = applyAll(game, state, events);
  // 止まる対局や同じ期限で起き続ける対局を保存する前に見つける。
  if (isExpired(game, next, context) && game.deadline(next) !== previousDeadline) {
    throw new Error("期限が今より後に進んでいません");
  }
  const waiting = game.turns(next).length > 0 || game.deadline(next) !== null;
  if (waiting === (game.outcome(next) !== null)) {
    throw new Error(waiting ? "終局後も操作か期限を待っています" : "終局せずに進行が止まりました");
  }
  return { events, state: next };
}

function applyAll<T extends GameTypes>(
  game: Game<T>,
  state: T["state"],
  events: readonly T["event"][],
): T["state"] {
  return events.reduce<T["state"]>((current, event) => game.apply(current, event), state);
}

function isExpired<T extends GameTypes>(game: Game<T>, state: T["state"], context: Context) {
  const deadline = game.deadline(state);
  return deadline !== null && deadline <= context.now;
}

function assertNotExpired<T extends GameTypes>(game: Game<T>, state: T["state"], context: Context) {
  if (isExpired(game, state, context)) throw new Error("先に expire で期限を処理してください");
}

// 保存した記録からの再生と進行中の対局を同じ値から作る。
function throughJson<V>(value: V): V {
  return JSON.parse(JSON.stringify(value)) as V;
}
