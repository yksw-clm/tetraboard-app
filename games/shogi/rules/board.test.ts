import { expect, test } from "vitest";
import { pieceRules, type Position } from "./board.ts";
import { initialSfen, readMove, readPosition } from "./test-position.ts";

const rules = pieceRules([0, 2]);

function perft(position: Position, seat: number, depth: number): number {
  const moves = rules.legalMoves(position, seat);
  if (depth === 1) return moves.length;
  let count = 0;
  for (const move of moves) count += perft(rules.play(position, seat, move), 1 - seat, depth - 1);
  return count;
}

const tactical = "l6nl/5+P1gk/2np1S3/p1p4Pp/3P2Sp1/1PPb2P1P/P5GS1/R8/LN4bKL w GR5pnsg";

test.each([
  ["平手", initialSfen, 1, 30],
  ["平手", initialSfen, 2, 900],
  ["平手", initialSfen, 3, 25470],
  ["平手", initialSfen, 4, 719731],
  ["王手とピンと駒打ち", tactical, 1, 207],
  ["王手とピンと駒打ち", tactical, 2, 28684],
  ["最多の合法手", "R8/2K1S1SSk/4B4/9/9/9/9/9/1L1L1L3 b RBGSNLP3g3n17p", 1, 593],
  ["合法手なし", "+R+N+SGKG+S+N+R/+B+N+SG+LG+S+N+B/P+LPP+LPP+LP/1P2P2P1/9/9/9/9/4k4 b 9P", 1, 0],
  ["双方の利きが交わる局面", "r7k/6K2/7SP/4s2bb/9/9/9/9/9 b r4g2s4n4l17p", 1, 4],
  [
    "応手が一つの局面",
    "l7l/5bS2/p1np5/6Sk1/4p2B1/PSpPPn1G1/1P1G2g1N/2+l6/L1KN1+r3 b R3Pgs7p",
    1,
    1,
  ],
])("perft %s (%s) 深さ %i", (_name, sfen, depth, expected) => {
  const position = readPosition(sfen);
  expect(perft(position, position.seat, depth)).toBe(expected);
});

test.each([
  ["打ち歩詰め", "kn7/9/1G7/9/9/9/9/9/8K b P", [], ["P*a2"]],
  ["王が逃げられる", "k8/9/1G7/9/9/9/9/9/8K b P", ["P*a2"], []],
  ["打った歩を取れる", "kn7/8r/1G7/9/9/9/9/9/7K1 b P", ["P*a2"], []],
  ["二歩と歩の行き所", "4k4/9/9/9/9/9/P8/9/4K4 b P", ["P*b2"], ["P*a5", "P*b1"]],
  ["と金は二歩に数えない", "4k4/9/9/9/9/9/+P8/9/4K4 b P", ["P*a5"], []],
  ["香と桂の行き所", "4k4/9/9/9/9/9/9/9/4K4 b NL", ["N*a3"], ["L*a1", "N*a1", "N*a2"]],
  ["後手の行き所", "4k4/9/9/9/9/9/9/9/4K4 w nlp", ["N*a7"], ["P*a9", "L*a9", "N*a8"]],
  ["歩は必ず成る", "4k4/P8/9/9/9/9/9/9/4K4 b -", ["a2a1+"], ["a2a1"]],
  ["香は最終段だけ", "4k4/9/L8/9/9/9/9/9/4K4 b -", ["a3a2", "a3a1+"], ["a3a1"]],
  ["桂は最後の2段", "4k4/9/9/N8/9/9/9/9/4K4 b -", ["a4b2+"], ["a4b2"]],
  ["敵陣を出るときも成れる", "4k4/9/B8/9/9/9/9/9/4K4 b -", ["a3d6+"], []],
  ["敵陣の外では成れない", "4k4/9/9/9/B8/9/9/9/4K4 b -", ["a5b6"], ["a5b6+"]],
  ["金は成れない", "4k4/9/G8/9/9/9/9/9/4K4 b -", ["a3a2"], ["a3a2+"]],
  ["王手を放置できない", "4k4/9/9/9/4r4/9/9/9/4KG3 b -", ["f9e8"], ["f9f8"]],
  ["王の前の駒は王手を開けない", "4k4/9/9/9/4r4/9/9/4G4/4K4 b -", ["e8e7"], ["e8d8"]],
])("%s", (_name, sfen, allowed, forbidden) => {
  const position = readPosition(sfen);
  const moves = rules.legalMoves(position, position.seat);
  for (const move of allowed) expect(moves).toContainEqual(readMove(move));
  for (const move of forbidden) expect(moves).not.toContainEqual(readMove(move));
});

test("取った成駒は不成で持ち駒になり、元の局面は保たれる", () => {
  const position = readPosition("4k4/9/9/9/+r8/P8/9/9/4K4 b -");
  const before = structuredClone(position);
  const result = rules.play(position, 0, readMove("a6a5"));
  expect(result.hands[0].rook).toBe(1);
  expect(position).toEqual(before);
});
