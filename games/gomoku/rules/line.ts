import type { Square } from "@tetraboard/line-board";

export function isExactFive(squares: readonly Square[]): boolean {
  return squares.length === 5;
}
