import type { Seat } from "@tetraboard/game-core";

export type Square = number;

// 配列なら JSON に通したあとも、画面やテストから同じ形で読める。
export type Board = readonly (Seat | null)[];

const width = 8;
const directions = [
  [-1, -1],
  [-1, 0],
  [-1, 1],
  [0, -1],
  [0, 1],
  [1, -1],
  [1, 0],
  [1, 1],
];

export function flippedBy(board: Board, seat: Seat, square: Square): readonly Square[] {
  const flipped: Square[] = [];
  if (board[square] !== null) return flipped;

  const row = Math.floor(square / width);
  const column = square % width;
  for (const [dr, dc] of directions) {
    const start = flipped.length;
    let r = row + dr;
    let c = column + dc;
    while (r >= 0 && r < width && c >= 0 && c < width) {
      const next = r * width + c;
      const owner = board[next];
      if (owner === null) break;
      if (owner === seat) break;
      flipped.push(next);
      r += dr;
      c += dc;
    }
    if (
      flipped.length > start &&
      (r < 0 || r >= width || c < 0 || c >= width || board[r * width + c] !== seat)
    ) {
      flipped.length = start;
    }
  }
  return flipped;
}

export function place(board: Board, seat: Seat, square: Square, flipped: readonly Square[]): Board {
  const next = board.slice();
  next[square] = seat;
  for (const other of flipped) next[other] = seat;
  return next;
}

export function isEdge(square: Square): boolean {
  const row = Math.floor(square / width);
  const column = square % width;
  return row === 0 || row === width - 1 || column === 0 || column === width - 1;
}

const corners = new Set<Square>([0, width - 1, width * (width - 1), width * width - 1]);

export function chooseSquare(
  moves: readonly Square[],
  score: (square: Square) => number,
  noise: number,
  random: () => number,
): Square | null {
  const cornerMoves = moves.filter((square) => corners.has(square));
  const candidates = cornerMoves.length > 0 ? cornerMoves : moves;

  let best = null;
  let bestScore = -Infinity;
  for (const square of candidates) {
    const candidate = score(square) + noise * random();
    if (candidate > bestScore) {
      best = square;
      bestScore = candidate;
    }
  }
  return best;
}
