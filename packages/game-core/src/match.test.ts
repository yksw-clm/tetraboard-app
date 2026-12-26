import { expect, expectTypeOf, test, vi } from "vitest";
import {
  act,
  expire,
  replay,
  startMatch,
  withdraw,
  type Game,
  type MatchRecord,
  type Side,
} from "./index.ts";

interface State {
  readonly number: number;
  readonly deadline: number | null;
  readonly outcome: readonly Side[] | null;
}

interface Types {
  settings: number;
  action: "end";
  event: State;
  state: State;
  view: number;
}

const context = { now: 0, random: () => 0 };
const ending = { number: 0, deadline: null, outcome: [{ seats: [0], rank: 1 }] };
const game: Game<Types> = {
  parseSettings: (input) => (typeof input === "number" ? input : null),
  seatCounts: () => [1],
  initialState: () => ({ number: 0, deadline: null, outcome: null }),
  start: (_, { now }) => [{ number: 1, deadline: now + 10, outcome: null }],
  parseAction: (input) => (input === "end" ? input : null),
  decide: () => ({ ok: true, events: [ending] }),
  withdraw: () => [ending],
  expire: (state, { now }) => [{ ...state, deadline: now + 10 }],
  apply: (_, event) => event,
  turns: ({ number }) => (number ? [{ seat: 0, number }] : []),
  deadline: (state) => state.deadline,
  outcome: (state) => state.outcome,
  view: (state) => state.number,
};
const request = { seat: 0, turn: 1, action: "end" };

test("許されない席数では始められない", () => {
  expect(() => startMatch(game, 0, 2, context)).toThrow("2 席");
});

test("進行中の状態は設定と出来事を JSON に保存して再生した状態と一致する", () => {
  const settings = { setting: undefined };
  const event = { fact: undefined };
  interface JsonTypes {
    settings: typeof settings;
    state: { settings: typeof settings; event: typeof event | null };
    action: never;
    event: typeof event;
    view: null;
  }
  const jsonGame: Game<JsonTypes> = {
    parseSettings: () => null,
    seatCounts: () => [1],
    initialState: (value) => ({ settings: value, event: null }),
    start: () => [event],
    parseAction: () => null,
    decide: () => ({ ok: false, reason: "finished" }),
    withdraw: () => [],
    expire: () => [],
    apply: (state, fact) => ({ ...state, event: fact }),
    turns: () => [],
    deadline: () => null,
    outcome: () => ending.outcome,
    view: () => null,
  };
  const step = startMatch(jsonGame, settings, 1, context);
  const record: MatchRecord<JsonTypes> = JSON.parse(
    JSON.stringify({ settings, seatCount: 1, events: step.events }),
  );
  expect(replay(jsonGame, record)).toStrictEqual(step.state);
});

test("番を操作の形より先に見て、断った操作は規則に渡さない", () => {
  const decide = vi.fn<typeof game.decide>(game.decide);
  const parseAction = vi.fn<typeof game.parseAction>(game.parseAction);
  const traced = { ...game, decide, parseAction };
  const { state } = startMatch(traced, 0, 1, context);
  for (const { current, input } of [
    { current: state, input: { ...request, seat: 1 } },
    { current: state, input: { ...request, turn: 0, action: false } },
    { current: ending, input: request },
  ]) {
    expect(act(traced, current, input, context)).toEqual({ ok: false, reason: "not_your_turn" });
  }
  expect(parseAction).not.toHaveBeenCalled();
  expect(act(traced, state, { ...request, action: false }, context)).toEqual({
    ok: false,
    reason: "invalid_action",
  });
  expect(decide).not.toHaveBeenCalled();
  expect(act(traced, state, request, context)).toEqual({
    ok: true,
    events: [ending],
    state: ending,
  });
});

test.each([10, 11])("期限を先に処理する必要がある (now=%i)", (now) => {
  const { state } = startMatch(game, 0, 1, context);
  expect(() => act(game, state, request, { ...context, now })).toThrow("先に expire");
  expect(() => withdraw(game, state, 0, "left", { ...context, now })).toThrow("先に expire");
});

test("終局後の離脱では出来事を作らず、同じ状態を返す", () => {
  const onWithdraw = vi.fn<typeof game.withdraw>(game.withdraw);
  const result = withdraw({ ...game, withdraw: onWithdraw }, ending, 0, "left", context);
  expect(result.events).toHaveLength(0);
  expect(result.state).toBe(ending);
  expect(onWithdraw).not.toHaveBeenCalled();
});

test("期限前は同じ状態を返し、大きく遅れたら現在から期限を取る", () => {
  const { state } = startMatch(game, 0, 1, context);
  const early = expire(game, state, { ...context, now: 9 });
  expect(early.events).toEqual([]);
  expect(early.state).toBe(state);
  expect(expire(game, state, { ...context, now: 10000 }).state.deadline).toBe(10010);
});

test.each([
  { next: { ...ending, deadline: 0 }, message: "期限が今より後に進んでいません" },
  { next: { ...ending, outcome: null }, message: "終局せずに進行が止まりました" },
  { next: { ...ending, number: 1 }, message: "終局後も操作か期限を待っています" },
])("壊れた進行を見つける ($message)", ({ next, message }) => {
  expect(() => startMatch({ ...game, start: () => [next] }, 0, 1, context)).toThrow(message);
});

test("個別の型のゲームを型変換せず登録して動かせる", () => {
  const games: Record<string, Game> = { sample: game };
  const selected = games.sample;
  const settings = selected.parseSettings(0);
  const step = startMatch(selected, settings, 1, context);
  expect(selected.view(replay(selected, { settings, seatCount: 1, events: step.events }), 0)).toBe(
    1,
  );
});

test("時間切れの理由は規則が受け取り、対局の withdraw には渡せない", () => {
  expectTypeOf<"timeout">().toExtend<Parameters<typeof game.withdraw>[2]>();
  expectTypeOf<"timeout">().not.toExtend<Parameters<typeof withdraw>[3]>();
});

test.each([10, 11])("離脱の期限が対局の期限以後なら時間切れを先に処理する (dueAt=%i)", (dueAt) => {
  const { state } = startMatch(game, 0, 1, context);
  expect(() => withdraw(game, state, 0, "disconnected", { ...context, now: 20 }, dueAt)).toThrow(
    "先に expire",
  );
});

test("遅れて離脱を処理しても、変わらなかった期限を続けて処理できる", () => {
  const remainingTurn: Game<Types> = { ...game, withdraw: (state: State) => [state] };
  const { state } = startMatch(remainingTurn, 0, 1, context);
  const processing = { ...context, now: 20 };

  const result = withdraw(remainingTurn, state, 0, "disconnected", processing, 9);

  expect(result.state.deadline).toBe(10);
  expect(expire(remainingTurn, result.state, processing).state.deadline).toBe(30);
});

test("遅れて離脱を処理するときも、新しい期限が過去なら例外になる", () => {
  const broken: Game<Types> = { ...game, withdraw: (state: State) => [{ ...state, deadline: 19 }] };
  const { state } = startMatch(broken, 0, 1, context);

  expect(() => withdraw(broken, state, 0, "disconnected", { ...context, now: 20 }, 9)).toThrow(
    "期限が今より後に進んでいません",
  );
});
