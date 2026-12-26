import type { Seat } from "@tetraboard/game-core";

/** 左上の a1 から行ごとに並べる。マス番号は着手の記録に残る。 */
export type Square = number;
export const handKinds = ["rook", "bishop", "gold", "silver", "knight", "lance", "pawn"] as const;
export type HandKind = (typeof handKinds)[number];
export type PieceKind = "king" | HandKind;

export interface Piece {
  readonly seat: Seat;
  readonly kind: PieceKind;
  readonly promoted: boolean;
}

export type Board = readonly (Piece | null)[];
export type Hand = Readonly<Record<HandKind, number>>;
export const emptyHand: Hand = {
  rook: 0,
  bishop: 0,
  gold: 0,
  silver: 0,
  knight: 0,
  lance: 0,
  pawn: 0,
};

export interface Position {
  readonly board: Board;
  readonly hands: readonly Hand[];
}

export type Move =
  | { readonly type: "move"; readonly from: Square; readonly to: Square; readonly promote: boolean }
  | { readonly type: "drop"; readonly kind: HandKind; readonly to: Square };

const width = 9;
const size = width * width;

function isSquare(value: unknown): value is Square {
  return typeof value === "number" && Number.isInteger(value) && value >= 0 && value < size;
}

function isHandKind(value: unknown): value is HandKind {
  return handKinds.some((kind) => kind === value);
}

export function parseMove(input: unknown): Move | null {
  if (input === null || typeof input !== "object" || !("type" in input)) return null;
  if (!("to" in input) || !isSquare(input.to)) return null;
  if (input.type === "drop" && "kind" in input && isHandKind(input.kind)) {
    return { type: "drop", kind: input.kind, to: input.to };
  }
  if (
    input.type === "move" &&
    "from" in input &&
    isSquare(input.from) &&
    "promote" in input &&
    typeof input.promote === "boolean"
  ) {
    return { type: "move", from: input.from, to: input.to, promote: input.promote };
  }
  return null;
}

export function sameMove(a: Move, b: Move): boolean {
  if (a.to !== b.to) return false;
  return a.type === "drop"
    ? b.type === "drop" && a.kind === b.kind
    : b.type === "move" && a.from === b.from && a.promote === b.promote;
}

/** 上向きを基準に、時計回りに 90 度ずつ回す。 */
export type Facing = 0 | 1 | 2 | 3;

const directions = [
  [0, -1],
  [1, -1],
  [1, 0],
  [1, 1],
  [0, 1],
  [-1, 1],
  [-1, 0],
  [-1, -1],
] as const;

function offset(square: Square, dx: number, dy: number): Square | null {
  const x = (square % width) + dx;
  const y = Math.floor(square / width) + dy;
  return x >= 0 && x < width && y >= 0 && y < width ? y * width + x : null;
}

const squares = Array.from({ length: size }, (_, square) => square);
const rays = squares.map((square) =>
  directions.map(([dx, dy]) => {
    const ray: Square[] = [];
    for (let next = offset(square, dx, dy); next !== null; next = offset(next, dx, dy)) {
      ray.push(next);
    }
    return ray;
  }),
);

const facingsList = [0, 1, 2, 3] as const;
const knightTargets = facingsList.map((facing) => {
  const [dx, dy] = directions[facing * 2];
  return squares.map((square) =>
    [offset(square, 2 * dx - dy, 2 * dy + dx), offset(square, 2 * dx + dy, 2 * dy - dx)].filter(
      (target) => target !== null,
    ),
  );
});

const ranks = facingsList.map((facing) =>
  squares.map((square) => {
    const x = square % width;
    const y = Math.floor(square / width);
    return [y, width - 1 - x, width - 1 - y, x][facing];
  }),
);

const files = [
  squares.map((square) => square % width),
  squares.map((square) => Math.floor(square / width)),
];

interface Movement {
  readonly steps: readonly number[];
  readonly slides: readonly number[];
}

const orthogonal = [0, 2, 4, 6];
const diagonal = [1, 3, 5, 7];
const gold: Movement = { steps: [0, 1, 2, 4, 6, 7], slides: [] };
const base: Record<PieceKind, Movement> = {
  king: { steps: [0, 1, 2, 3, 4, 5, 6, 7], slides: [] },
  rook: { steps: [], slides: orthogonal },
  bishop: { steps: [], slides: diagonal },
  gold,
  silver: { steps: [0, 1, 3, 5, 7], slides: [] },
  knight: { steps: [], slides: [] },
  lance: { steps: [], slides: [0] },
  pawn: { steps: [0], slides: [] },
};
const promoted: Record<PieceKind, Movement> = {
  ...base,
  rook: { steps: diagonal, slides: orthogonal },
  bishop: { steps: orthogonal, slides: diagonal },
  silver: gold,
  knight: gold,
  lance: gold,
  pawn: gold,
};

function rotate(movement: Movement, facing: Facing) {
  const steps = movement.steps.map((direction) => (direction + facing * 2) % 8);
  const slides = movement.slides.map((direction) => (direction + facing * 2) % 8);
  return {
    steps,
    slides,
    reach: directions.map((_, direction) =>
      slides.includes(direction) ? width - 1 : Number(steps.includes(direction)),
    ),
  };
}

function deadRank(kind: PieceKind, rank: number): boolean {
  return kind === "knight" ? rank < 2 : (kind === "lance" || kind === "pawn") && rank === 0;
}

function kingSquare(board: Board, seat: Seat): Square {
  return board.findIndex((piece) => piece?.seat === seat && piece.kind === "king");
}

function play(position: Position, seat: Seat, move: Move): Position {
  const board = position.board.slice();
  const hands = position.hands.slice();
  if (move.type === "drop") {
    board[move.to] = { seat, kind: move.kind, promoted: false };
    hands[seat] = { ...hands[seat], [move.kind]: hands[seat][move.kind] - 1 };
  } else {
    const piece = board[move.from];
    if (!piece) throw new Error("移動元に駒がありません");
    const captured = board[move.to];
    board[move.from] = null;
    board[move.to] = move.promote ? { ...piece, promoted: true } : piece;
    if (captured && captured.kind !== "king") {
      const { kind } = captured;
      hands[seat] = { ...hands[seat], [kind]: hands[seat][kind] + 1 };
    }
  }
  return { board, hands };
}

export function pieceRules(facings: readonly Facing[]) {
  const movements = facings.map((facing) => ({
    normal: Object.fromEntries(
      Object.entries(base).map(([kind, movement]) => [kind, rotate(movement, facing)]),
    ),
    promoted: Object.fromEntries(
      Object.entries(promoted).map(([kind, movement]) => [kind, rotate(movement, facing)]),
    ),
  }));

  function movementOf(piece: Piece) {
    const table = movements[piece.seat];
    return (piece.promoted ? table.promoted : table.normal)[piece.kind];
  }

  function attacked(board: Board, king: Square, seat: Seat): boolean {
    if (king === -1) return false;
    const kingRays = rays[king];
    for (let direction = 0; direction < directions.length; direction++) {
      const ray = kingRays[direction];
      for (let i = 0; i < ray.length; i++) {
        const piece = board[ray[i]];
        if (piece === null) continue;
        if (piece.seat !== seat && movementOf(piece).reach[(direction + 4) % 8] > i) {
          return true;
        }
        break;
      }
    }
    for (const [opponent, facing] of facings.entries()) {
      if (opponent === seat) continue;
      for (const from of knightTargets[(facing + 2) % 4][king]) {
        const piece = board[from];
        if (piece?.seat === opponent && piece.kind === "knight" && !piece.promoted) return true;
      }
    }
    return false;
  }

  function inPromotionZone(seat: Seat, square: Square): boolean {
    return ranks[facings[seat]][square] < 3;
  }

  function scanMoves(
    board: (Piece | null)[],
    seat: Seat,
    king: Square,
    accept: (move: Move) => boolean,
  ): boolean {
    const facing = facings[seat];
    for (let from = 0; from < size; from++) {
      const piece = board[from];
      if (piece?.seat !== seat) continue;

      const canPromote = !piece.promoted && piece.kind !== "king" && piece.kind !== "gold";
      const startsInZone = canPromote && inPromotionZone(seat, from);

      const visit = (to: Square): boolean => {
        const captured = board[to];
        if (captured?.seat === seat || captured?.kind === "king") return false;
        // 自玉への利きは成りの有無で変わらないので、両方を一度に調べる。
        board[from] = null;
        board[to] = piece;
        const safe = !attacked(board, piece.kind === "king" ? to : king, seat);
        board[from] = piece;
        board[to] = captured;
        if (!safe) return false;

        if (
          (piece.promoted || !deadRank(piece.kind, ranks[facing][to])) &&
          accept({ type: "move", from, to, promote: false })
        )
          return true;
        return (
          canPromote &&
          (startsInZone || inPromotionZone(seat, to)) &&
          accept({ type: "move", from, to, promote: true })
        );
      };

      if (piece.kind === "knight" && !piece.promoted) {
        for (const to of knightTargets[facing][from]) {
          if (visit(to)) return true;
        }
        continue;
      }
      const movement = movementOf(piece);
      for (const direction of movement.steps) {
        const to = rays[from][direction][0];
        if (to !== undefined && visit(to)) return true;
      }
      for (const direction of movement.slides) {
        for (const to of rays[from][direction]) {
          if (visit(to)) return true;
          if (board[to] !== null) break;
        }
      }
    }
    return false;
  }

  function scan(position: Position, seat: Seat, accept: (move: Move) => boolean): boolean {
    // 各候補の着手と取り消しに同じ写しを使い、探索中の変更を呼び出し元に漏らさない。
    const board = position.board.slice();
    const king = kingSquare(board, seat);
    if (scanMoves(board, seat, king, accept)) return true;

    const facing = facings[seat];
    const file = files[facing % 2];
    for (const kind of handKinds) {
      if (!(position.hands[seat][kind] > 0)) continue;
      const piece: Piece = { seat, kind, promoted: false };
      const pawnFiles = new Set<number>();
      if (kind === "pawn") {
        for (let from = 0; from < size; from++) {
          const existing = board[from];
          if (existing?.seat === seat && existing.kind === "pawn" && !existing.promoted) {
            pawnFiles.add(file[from]);
          }
        }
      }
      for (let to = 0; to < size; to++) {
        if (board[to] !== null || deadRank(kind, ranks[facing][to]) || pawnFiles.has(file[to]))
          continue;
        board[to] = piece;
        let legal = !attacked(board, king, seat);
        if (legal && kind === "pawn") {
          const target = rays[to][facing * 2][0];
          const checked = board[target];
          if (checked?.kind === "king" && checked.seat !== seat) {
            // 隣接する歩の王手は合駒で防げない。盤上の応手だけを調べればよい。
            legal = scanMoves(board, checked.seat, target, () => true);
          }
        }
        board[to] = null;
        if (legal && accept({ type: "drop", kind, to })) return true;
      }
    }
    return false;
  }

  return {
    legalMoves(position: Position, seat: Seat): readonly Move[] {
      const moves: Move[] = [];
      scan(position, seat, (move) => {
        moves.push(move);
        return false;
      });
      return moves;
    },
    canMove: (position: Position, seat: Seat): boolean => scan(position, seat, () => true),
    play,
    inCheck: (board: Board, seat: Seat): boolean => attacked(board, kingSquare(board, seat), seat),
    kingSquare,
    inPromotionZone,
  };
}
