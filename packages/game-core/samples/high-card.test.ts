import { expect, test } from "vitest";
import type { ChooseAction, Game } from "../src/index.ts";
import { createHighCard } from "./high-card.ts";
import { MemoryRoom, testContext } from "./memory-room.ts";

type Types = ReturnType<typeof createHighCard> extends Game<infer T> ? T : never;
const game = createHighCard({ points: 1 });
const choose: ChooseAction<Types> = (view) =>
  view.card !== null && view.card >= 2 ? "stay" : "fold";
const settings = { rounds: 2, turnMs: 10 };

test("隠れた札だけ違うとき、ほかの席と観戦者の表示も CPU の選択も等しい", () => {
  const one = MemoryRoom.start(game, settings, 2, testContext(0, [0, 0.9]));
  const two = MemoryRoom.start(game, settings, 2, testContext(0, [0.2, 0.9]));
  expect(one.recordJson).not.toEqual(two.recordJson);
  expect(one.view(0).card).not.toEqual(two.view(0).card);
  expect(one.view(1)).toEqual(two.view(1));
  expect(one.view("spectator")).toEqual(two.view("spectator"));
  expect(one.view(1).card).toBe(12);
  expect(one.view("spectator").card).toBeNull();
  expect(choose(one.view(1), 1, testContext().random)).toEqual(
    choose(two.view(1), 1, testContext().random),
  );
});

test("期限で降りた札は終局後も伏せられ、残った札は全員に公開される", () => {
  const room = MemoryRoom.start(game, { ...settings, rounds: 1 }, 2, testContext());
  room.expire(testContext(10));
  expect(room.view(0).choice).toBe("fold");
  expect(room.turns()).toEqual([{ seat: 1, number: 2 }]);
  expect(room.deadline()).toBe(20);
  expect(room.cpu(1, choose, testContext(10))).toEqual({ ok: true });
  expect(room.view(0).card).toBe(1);
  for (const viewer of [0, 1, "spectator"] satisfies readonly (number | "spectator")[]) {
    expect(room.view(viewer).history).toEqual([{ cards: { 1: 2 }, winner: 1, points: 1 }]);
  }
  expect(room.view(1).card).toBe(2);
  expect(room.view("spectator").card).toBeNull();
  expect(room.outcome()).toEqual([
    { seats: [0], rank: 2 },
    { seats: [1], rank: 1 },
  ]);
});

test("最後の席が時間切れで降りると次の勝負を配り直す", () => {
  const room = MemoryRoom.start(game, settings, 2, testContext());
  room.expire(testContext(10));
  room.expire(testContext(20, [0.9, 0]));
  expect(room.view("spectator").history).toEqual([{ cards: {}, winner: null, points: 0 }]);
  expect(room.view(0).card).toBe(12);
  expect(room.turns()).toEqual([{ seat: 0, number: 3 }]);
});

test("2回目の配札も再生でき、規則変更後は次の勝負から新しい点を入れる", () => {
  const room = MemoryRoom.start(game, settings, 2, testContext());
  expect(room.cpu(0, choose, testContext())).toEqual({ ok: true });
  expect(room.cpu(1, choose, testContext(0, [0.9, 0]))).toEqual({ ok: true });
  const changed = createHighCard({ points: 4 });
  const resumed = new MemoryRoom(changed, room.recordJson);
  expect(resumed.view(0)).toEqual(room.view(0));
  expect(resumed.view(0).card).toBe(12);
  for (const active of [room, resumed]) {
    expect(active.cpu(0, choose, testContext())).toEqual({ ok: true });
    expect(active.cpu(1, choose, testContext())).toEqual({ ok: true });
  }
  expect(room.view("spectator").scores).toEqual([1, 1]);
  expect(resumed.view("spectator").scores).toEqual([4, 1]);
  const historical = new MemoryRoom(changed, room.recordJson);
  expect(historical.view("spectator")).toEqual(room.view("spectator"));
  expect(historical.outcome()).toEqual([
    { seats: [0], rank: 1 },
    { seats: [1], rank: 1 },
  ]);
});

test("固定した JSON の記録を新しい規則でも同じ点と順位で再生する", () => {
  const room = new MemoryRoom(
    createHighCard({ points: 9 }),
    `{
    "settings": {"rounds": 1, "turnMs": 10},
    "seatCount": 2,
    "events": [
      {"type": "dealt", "cards": {"0": 13, "1": 12}, "turn": {"seat": 0, "number": 1}, "deadline": 10},
      {"type": "chose", "seat": 0, "action": "stay"},
      {"type": "waiting", "turn": {"seat": 1, "number": 2}, "deadline": 11},
      {"type": "chose", "seat": 1, "action": "fold"},
      {"type": "revealed", "cards": {"0": 13}, "winner": 0, "points": 3},
      {"type": "finished", "outcome": [{"seats": [0], "rank": 1}, {"seats": [1], "rank": 2}]}
    ]
  }`,
  );
  expect(room.view("spectator").scores).toEqual([3, 0]);
  expect(room.view("spectator").history).toEqual([{ cards: { 0: 13 }, winner: 0, points: 3 }]);
  expect(room.outcome()).toEqual([
    { seats: [0], rank: 1 },
    { seats: [1], rank: 2 },
  ]);
});

test("知らない出来事は再生時に例外になる", () => {
  const room = new MemoryRoom(
    game,
    '{"settings":{"rounds":1,"turnMs":10},"seatCount":2,"events":[{"type":"unknown"}]}',
  );
  expect(() => room.view("spectator")).toThrow("未知の出来事");
});

test("番でない席が抜けても期限を保ち、以後は配札せず下位になる", () => {
  const room = MemoryRoom.start(game, settings, 3, testContext());
  room.withdraw(2, "disconnected", testContext(1));
  expect(room.turns()).toEqual([{ seat: 0, number: 1 }]);
  expect(room.deadline()).toBe(10);
  room.cpu(0, choose, testContext(1));
  room.cpu(1, choose, testContext(1));
  expect(room.view(2).card).toBeNull();
  room.withdraw(1, "resigned", testContext(2));
  expect(room.outcome()).toEqual([
    { seats: [0], rank: 1 },
    { seats: [2], rank: 2 },
    { seats: [1], rank: 2 },
  ]);
});
