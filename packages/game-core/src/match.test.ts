import { expect, test, vi } from "vitest";
import { act, expire, replay, startMatch, withdraw, type Game, type Side } from "./index.ts";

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
