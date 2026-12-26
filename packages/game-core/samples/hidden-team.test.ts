import { expect, test } from "vitest";
import type { ChooseAction, Game, Seat } from "../src/index.ts";
import { hiddenTeam } from "./hidden-team.ts";
import { MemoryRoom, testContext } from "./memory-room.ts";

type Types = typeof hiddenTeam extends Game<infer T> ? T : never;
const settings = { hiders: 1, talkMs: 10, actMs: 20 };
const choose: ChooseAction<Types> = (view, seat) => {
  if (view.phase === "vote") return { type: "vote", target: view.alive[0] };
  if (view.phase === "night") {
    const target = view.alive.find((other) => other !== seat && !view.hiders.includes(other));
    return target === undefined ? null : { type: "choose", target };
  }
  return null;
};

function send(room: MemoryRoom<Types>, seat: Seat, action: Types["action"], now: number) {
  const turn = room.turns().find((open) => open.seat === seat);
  if (turn === undefined) throw new Error("操作できる席がありません");
  return room.act({ seat, turn: turn.number, action }, testContext(now));
}

test.each([
  [0, 1, 2],
  [2, 0, 1],
])("どの順でも同じ番で投票できる (%i, %i, %i)", (...order) => {
  const room = MemoryRoom.start(hiddenTeam, settings, 3, testContext());
  room.expire(testContext(10));
  const turns = room.turns();
  const observer = room.view("spectator");
  for (const [index, seat] of order.entries()) {
    const watching = order
      .filter((other) => other !== seat)
      .map((other) => ({
        other,
        view: room.view(other),
        turn: room.turns().find((open) => open.seat === other),
      }));
    const turn = turns.find((open) => open.seat === seat)?.number;
    expect(turn).toBe(2);
    expect(
      room.act({ seat, turn: turn ?? 0, action: { type: "vote", target: 0 } }, testContext(11)),
    ).toEqual({ ok: true });
    if (index === order.length - 1) continue;
    expect(room.view(seat).ownVote).toBe(0);
    expect(room.view("spectator")).toEqual(observer);
    for (const { other, view, turn: otherTurn } of watching) {
      expect(room.view(other)).toEqual(view);
      expect(room.turns().find((open) => open.seat === other)).toEqual(otherTurn);
    }
  }
  expect(room.view("spectator").ballots).toEqual([order.map((seat) => ({ seat, target: 0 }))]);
  expect(room.outcome()).toEqual([
    { seats: [1, 2], rank: 1 },
    { seats: [0], rank: 2 },
  ]);
});

test("期限だけで昼の会話から投票、夜、次の昼へ進む", () => {
  const room = MemoryRoom.start(hiddenTeam, settings, 3, testContext());
  expect(room.cpu(0, choose, testContext())).toBeNull();
  room.expire(testContext(10));
  expect(room.view("spectator").phase).toBe("vote");
  room.expire(testContext(30));
  expect(room.view("spectator").phase).toBe("night");
  room.expire(testContext(50));
  expect(room.view("spectator").phase).toBe("talk");
  expect(room.deadline()).toBe(60);
});

test("昼の発言は全員と観戦者に見える", () => {
  const room = MemoryRoom.start(hiddenTeam, settings, 3, testContext());
  expect(send(room, 1, { type: "say", text: "昼の相談" }, 1)).toEqual({ ok: true });
  const messages = [{ seat: 1, text: "昼の相談", audience: "all" }];
  for (const seat of [0, 1, 2]) expect(room.view(seat).messages).toEqual(messages);
  expect(room.view("spectator").messages).toEqual(messages);
});

test("夜の会話と未締切の選択はほかの生存席と観戦者から見えない", () => {
  const room = MemoryRoom.start(hiddenTeam, { ...settings, hiders: 2 }, 6, testContext());
  room.expire(testContext(10));
  room.expire(testContext(30));
  const observer = room.view("spectator");
  const views = [2, 3, 4, 5].map((seat) => room.view(seat));
  const turns = room.turns();
  expect(room.view(1).hiders).toEqual([0, 1]);
  expect(send(room, 0, { type: "say", text: "夜の相談" }, 31)).toEqual({ ok: true });
  expect(room.view(1).messages).toEqual([{ seat: 0, text: "夜の相談", audience: "hiders" }]);
  expect(send(room, 0, { type: "choose", target: 2 }, 31)).toEqual({ ok: true });
  expect(room.turns()).toEqual(turns.filter(({ seat }) => seat !== 0));
  expect(room.view("spectator")).toEqual(observer);
  expect([2, 3, 4, 5].map((seat) => room.view(seat))).toEqual(views);
  expect(
    room.act({ seat: 1, turn: 3, action: { type: "choose", target: 3 } }, testContext(31, [0.9])),
  ).toEqual({ ok: true });
  expect(room.view("spectator").alive).toEqual([0, 1, 2, 4, 5]);
  expect(room.view(3).hiders).toEqual([0, 1]);
  expect(room.view(3).messages).toEqual(room.view(1).messages);
});

test("役職だけ違うとき、知らない席と観戦者の表示も CPU の選択も等しい", () => {
  const first = MemoryRoom.start(hiddenTeam, settings, 4, testContext());
  const second = MemoryRoom.start(hiddenTeam, settings, 4, testContext(0, [0.3]));
  expect(first.recordJson).not.toEqual(second.recordJson);
  expect(first.view(0).hiders).not.toEqual(second.view(0).hiders);
  for (const room of [first, second]) room.expire(testContext(10));
  expect(first.view(2)).toEqual(second.view(2));
  expect(first.view("spectator")).toEqual(second.view("spectator"));
  expect(choose(first.view(2), 2, testContext().random)).toEqual(
    choose(second.view(2), 2, testContext().random),
  );
  const turn = first.turns().find(({ seat }) => seat === 2)?.number;
  for (const room of [first, second]) {
    expect(
      room.act({ seat: 2, turn: turn ?? 0, action: { type: "vote", target: 99 } }, testContext(11)),
    ).toEqual({ ok: false, reason: "invalid_target" });
  }
});

test.each([7, 8])("設定に応じた端の席数でも CPU で終局まで進む (%i 席)", (seatCount) => {
  const configured = { ...settings, hiders: 3 };
  expect(hiddenTeam.seatCounts(settings)).toEqual([3, 4, 5, 6, 7, 8]);
  expect(hiddenTeam.seatCounts(configured)).toEqual([7, 8]);
  const room = MemoryRoom.start(hiddenTeam, configured, seatCount, testContext());
  for (const now of [10, 41, 72]) {
    room.expire(testContext(now));
    for (const { seat } of room.turns())
      expect(room.cpu(seat, choose, testContext(now))).toEqual({ ok: true });
    if (room.outcome() === null) room.expire(testContext(now + 20));
  }
  expect(room.outcome()).toEqual([
    { seats: Array.from({ length: seatCount - 3 }, (_, index) => index + 3), rank: 1 },
    { seats: [0, 1, 2], rank: 2 },
  ]);
});

test("同数の昼投票では脱落せず、夜に隠れ役側が勝つと脱落席も陣営に入る", () => {
  const room = MemoryRoom.start(hiddenTeam, settings, 3, testContext());
  room.expire(testContext(10));
  for (const seat of [0, 1, 2])
    expect(send(room, seat, { type: "vote", target: seat }, 11)).toEqual({ ok: true });
  expect(room.view("spectator").alive).toEqual([0, 1, 2]);
  expect(room.cpu(0, choose, testContext(12))).toEqual({ ok: true });
  expect(room.outcome()).toEqual([
    { seats: [0], rank: 1 },
    { seats: [1, 2], rank: 2 },
  ]);
});

test("離脱で投票がそろえばその場で締め切る", () => {
  const room = MemoryRoom.start(hiddenTeam, settings, 4, testContext());
  room.expire(testContext(10));
  for (const seat of [0, 1, 2]) send(room, seat, { type: "vote", target: 0 }, 11);
  room.withdraw(3, "left", testContext(11));
  expect(room.outcome()).toEqual([
    { seats: [1, 2, 3], rank: 1 },
    { seats: [0], rank: 2 },
  ]);
  expect(room.view("spectator").ballots).toHaveLength(1);
});
