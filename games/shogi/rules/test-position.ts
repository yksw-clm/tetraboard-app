import { emptyHand, type Move, type Piece, type PieceKind, type Position } from "./board.ts";

const kinds: Readonly<Record<string, PieceKind>> = {
  k: "king",
  r: "rook",
  b: "bishop",
  g: "gold",
  s: "silver",
  n: "knight",
  l: "lance",
  p: "pawn",
};

export const initialSfen = "lnsgkgsnl/1r5b1/ppppppppp/9/9/9/PPPPPPPPP/1B5R1/LNSGKGSNL b -";

export function readPosition(sfen: string): Position & { seat: number } {
  const [placement, turn, holdings] = sfen.split(" ");
  const board: (Piece | null)[] = [];
  for (const row of placement.split("/")) {
    for (const token of row.matchAll(/\+?[A-Za-z]|[1-9]/g)) {
      const [value] = token;
      if (Number(value)) {
        board.push(...Array<null>(Number(value)).fill(null));
      } else {
        const letter = value.at(-1)!;
        board.push({
          seat: letter === letter.toUpperCase() ? 0 : 1,
          kind: kinds[letter.toLowerCase()],
          promoted: value.startsWith("+"),
        });
      }
    }
  }
  const hands = [{ ...emptyHand }, { ...emptyHand }];
  for (const [, count, letter] of holdings.matchAll(/(\d*)([A-Za-z])/g)) {
    const kind = kinds[letter.toLowerCase()];
    if (kind === "king") throw new Error("王は持ち駒にできません");
    hands[letter === letter.toUpperCase() ? 0 : 1][kind] = Number(count || 1);
  }
  return { board, hands, seat: turn === "b" ? 0 : 1 };
}

function square(text: string): number {
  return (Number(text[1]) - 1) * 9 + text.charCodeAt(0) - "a".charCodeAt(0);
}

export function readMove(text: string): Move {
  if (text[1] === "*") {
    const kind = kinds[text[0].toLowerCase()];
    if (kind === "king") throw new Error("王は打てません");
    return { type: "drop", kind, to: square(text.slice(2)) };
  }
  return {
    type: "move",
    from: square(text),
    to: square(text.slice(2)),
    promote: text.endsWith("+"),
  };
}
