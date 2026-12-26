import type { Profile } from "./protocol.ts";

export interface Player {
  readonly id: string;
  readonly profile: Profile;
  readonly left: boolean;
  readonly awaySince: number | null;
}

export interface RoomInfo {
  readonly game: string;
  readonly settings: unknown;
  readonly seatCount: number;
  readonly players: readonly Player[];
  readonly started: boolean;
  readonly attendedSince: number | null;
}

const attendedGrace = 60_000;
const unattendedGrace = 300_000;

export function hasPlayers(room: RoomInfo): boolean {
  return room.players.some(({ left }) => !left);
}

export function withPlayers(room: RoomInfo, players: readonly Player[], now: number): RoomInfo {
  const present = players.some(({ left, awaySince }) => !left && awaySince === null);
  return { ...room, players, attendedSince: present ? (room.attendedSince ?? now) : null };
}

export function attend(room: RoomInfo, present: ReadonlySet<string>, now: number): RoomInfo {
  const players = room.players.map((player) => {
    if (player.left) return player;
    const awaySince = present.has(player.id) ? null : (player.awaySince ?? now);
    return awaySince === player.awaySince ? player : { ...player, awaySince };
  });
  return players.every((player, seat) => player === room.players[seat])
    ? room
    : withPlayers(room, players, now);
}

export function leavesAt(room: RoomInfo, player: Player, playing: boolean): number | null {
  if (player.left || player.awaySince === null) return null;
  if (!playing) return player.awaySince + unattendedGrace;
  if (room.attendedSince !== null) {
    return Math.max(player.awaySince, room.attendedSince) + attendedGrace;
  }
  const unattendedSince = room.players.reduce(
    (latest, seat) => (seat.left ? latest : Math.max(latest, seat.awaySince ?? latest)),
    player.awaySince,
  );
  return unattendedSince + unattendedGrace;
}

export function nextLeave(
  room: RoomInfo,
  playing: boolean,
): { readonly seat: number; readonly at: number } | null {
  let next: { seat: number; at: number } | null = null;
  for (const [seat, player] of room.players.entries()) {
    const at = leavesAt(room, player, playing);
    if (at === null) continue;
    if (
      next === null ||
      at < next.at ||
      (at === next.at && player.awaySince! < room.players[next.seat].awaySince!)
    ) {
      next = { seat, at };
    }
  }
  return next;
}
