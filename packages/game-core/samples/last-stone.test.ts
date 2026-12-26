import { expect, test } from "vitest";
import { lastStone } from "./last-stone.ts";
import { MemoryRoom, testContext } from "./memory-room.ts";

test("続けて動く席にも新しい番を発行し、二重送信を断る", () => {
  const clock = testContext(0, [0.5]);
  const room = MemoryRoom.start(lastStone, { stones: 3 }, 4, clock);
  const [{ seat, number: turn }] = room.turns();
  expect(seat).toBe(2);
  const request = { seat, turn, action: 1 };
  expect(room.act(request, clock)).toEqual({ ok: true });
  expect(room.turns()).toEqual([{ seat, number: turn + 1 }]);
  expect(room.act(request, clock)).toEqual({ ok: false, reason: "not_your_turn" });
});

test("番でない席の離脱後はその席を飛ばし、脱落順で終局する", () => {
  const clock = testContext();
  const room = MemoryRoom.start(lastStone, { stones: 3 }, 4, clock);
  room.withdraw(2, "left", clock);
  expect(room.turns()).toEqual([{ seat: 0, number: 1 }]);
  expect(room.act({ seat: 0, turn: 1, action: 2 }, clock)).toEqual({ ok: true });
  expect(room.turns()).toEqual([{ seat: 1, number: 2 }]);
  expect(room.act({ seat: 1, turn: 2, action: 1 }, clock)).toEqual({ ok: true });
  expect(room.turns()).toEqual([{ seat: 3, number: 3 }]);
  expect(room.view("spectator").stones).toBe(3);
  expect(room.act({ seat: 3, turn: 3, action: 3 }, clock)).toEqual({ ok: true });
  expect(room.deadline()).toBeNull();
  expect(room.turns()).toEqual([]);
  expect(room.outcome()).toEqual([
    { seats: [0], rank: 1 },
    { seats: [3], rank: 2 },
    { seats: [1], rank: 3 },
    { seats: [2], rank: 4 },
  ]);
});
