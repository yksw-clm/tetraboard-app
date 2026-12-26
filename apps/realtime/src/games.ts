import { withClock, type ClockedView, type ClockSettings } from "@tetraboard/clock";
import type { Game, GameTypes } from "@tetraboard/game-core";
import { reversi } from "@tetraboard/reversi/rules";

function validClock(clock: ClockSettings): boolean {
  const validMain = clock.mainMs >= 60_000 && clock.mainMs <= 3_600_000;
  if (clock.type === "increment") {
    return (
      validMain &&
      (clock.incrementMs === 0 || (clock.incrementMs >= 1_000 && clock.incrementMs <= 60_000))
    );
  }
  return (validMain || clock.mainMs === 0) && clock.periodMs >= 5_000 && clock.periodMs <= 300_000;
}

export interface RoomGame extends Game {
  /** 配信する view だけから、表示時刻の下限を求める。 */
  snapshotTimeFloor?(view: unknown): number | undefined;
}

function timed<T extends GameTypes>(game: Game<T>): RoomGame {
  const clocked = withClock(game);
  return {
    ...clocked,
    snapshotTimeFloor(view) {
      const { clock } = view as ClockedView<T>;
      if (clock.running === null) return undefined;
      const { seat, deadline } = clock.running;
      const periodMs = clock.settings.type === "byoyomi" ? clock.settings.periodMs : 0;
      return deadline - clock.remainingMs[seat] - periodMs;
    },
    parseSettings(input) {
      const settings = clocked.parseSettings(input);
      return settings !== null && validClock(settings.clock) ? settings : null;
    },
  };
}

export const games: Readonly<Record<string, RoomGame>> = { reversi: timed(reversi) };
