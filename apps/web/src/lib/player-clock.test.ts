import { expect, test } from "vitest";
import { formatPlayerClock } from "./player-clock";

test.each([
  { remaining: 300_000, phase: "main", text: "05:00", low: false },
  { remaining: 30_001, phase: "main", text: "00:31", low: false },
  { remaining: 30_000, phase: "main", text: "00:30", low: true },
  { remaining: 5_001, phase: "byoyomi", text: "00:06", low: false },
  { remaining: 5_000, phase: "byoyomi", text: "00:05", low: true },
  { remaining: 1, phase: "byoyomi", text: "00:01", low: true },
  { remaining: -1, phase: "main", text: "00:00", low: true },
] as const)("残り時間 $remaining ms ($phase) の表示は $text", ({ remaining, phase, text, low }) => {
  expect(formatPlayerClock(remaining, phase)).toEqual({ text, low });
});
