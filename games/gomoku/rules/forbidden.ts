import { place, runsThrough, type Board, type Square } from "@tetraboard/line-board";
import { isExactFive } from "./line.ts";

export type ForbiddenReason = "double_three" | "double_four" | "overline";

interface Analysis {
  readonly wins: boolean;
  readonly reasons: readonly ForbiddenReason[];
}

/** 空点に黒が打つ場合の禁じ手を返す。 */
export function forbiddenReasons(board: Board, square: Square): readonly ForbiddenReason[] {
  return analyze(place(board, 0, square), square).reasons;
}

function analyze(board: Board, square: Square): Analysis {
  const runs = runsThrough(board, square);
  if (runs.some(({ squares }) => isExactFive(squares))) return { wins: true, reasons: [] };

  let threes = 0;
  let fours = 0;
  for (const [direction, run] of runs.entries()) {
    // 完成点が違っても、元の石が同じなら一つの四。
    const fourStones = new Set<string>();
    let three = false;
    for (const end of run.ends) {
      const extendedBoard = place(board, 0, end);
      const extended = runsThrough(extendedBoard, square)[direction]!;
      if (isExactFive(extended.squares)) {
        fourStones.add(extended.squares.filter((stone) => stone !== end).join(","));
      }
      if (threes >= 2 || three || extended.squares.length !== 4 || extended.ends.length !== 2) {
        continue;
      }

      const openFour = extended.ends.every((finish) =>
        isExactFive(runsThrough(place(extendedBoard, 0, finish), square)[direction]!.squares),
      );
      if (!openFour) continue;

      // 四に伸ばす手の合法性も調べる。再帰ごとに空点が一つ減る。
      const extension = analyze(extendedBoard, end);
      three = !extension.wins && extension.reasons.length === 0;
    }
    if (three) threes++;
    fours += fourStones.size;
  }

  const reasons: ForbiddenReason[] = [];
  if (threes >= 2) reasons.push("double_three");
  if (fours >= 2) reasons.push("double_four");
  if (runs.some(({ squares }) => squares.length > 5)) reasons.push("overline");
  return { wins: false, reasons };
}
