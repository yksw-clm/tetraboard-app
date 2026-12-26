import { expect, test } from "vitest";
import type { Game } from "../src/index.ts";
import { MemoryRoom, testContext } from "./memory-room.ts";

interface Types {
  settings: null;
  action: never;
  event: number;
  state: number;
  view: null;
}

test.each([
  { name: "別の番号に変わった", middle: 2 },
  { name: "番がなくなった", middle: null },
])("$name あとに同じ席へ古い番を出すと失敗する", ({ middle }) => {
  const game: Game<Types> = {
    parseSettings: () => null,
    seatCounts: () => [1],
    initialState: () => 0,
    start: () => [1],
    parseAction: () => null,
    decide: () => ({ ok: false, reason: "expired" }),
    withdraw: () => [],
    expire: (step) => [step + 1],
    apply: (_, step) => step,
    turns(step) {
      const number = step === 0 ? null : step === 2 ? middle : 1;
      return number === null ? [] : [{ seat: 0, number }];
    },
    deadline: (step) => step * 10,
    outcome: () => null,
    view: () => null,
  };

  const room = MemoryRoom.start(game, null, 1, testContext());
  room.expire(testContext(10));
  expect(room.turns()).toEqual(middle === null ? [] : [{ seat: 0, number: 2 }]);
  const previous = room.recordJson;
  expect(() => room.expire(testContext(20))).toThrow("席 0 の番 1 が再利用されました");
  expect(room.recordJson).toBe(previous);
});
