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
  readonly attendanceChangedAt: number;
}

const attendedGrace = 60_000;
const unattendedGrace = 300_000;

export function hasPlayers(room: RoomInfo): boolean {
  return room.players.some(({ left }) => !left);
}

function hasConnectedPlayer(players: readonly Player[]): boolean {
  return players.some(({ left, awaySince }) => !left && awaySince === null);
}

export function withPlayers(room: RoomInfo, players: readonly Player[], now: number): RoomInfo {
  const changed = hasConnectedPlayer(room.players) !== hasConnectedPlayer(players);
  return { ...room, players, attendanceChangedAt: changed ? now : room.attendanceChangedAt };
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

export function preserveLeaveGrace(room: RoomInfo, attendanceChangedAt: number): RoomInfo {
  const players = room.players.map((player) => {
    if (player.left || player.awaySince === null || player.awaySince >= attendanceChangedAt) {
      return player;
    }
    return { ...player, awaySince: attendanceChangedAt };
  });
  return players.every((player, seat) => player === room.players[seat])
    ? room
    : { ...room, players };
}

export function leavesAt(room: RoomInfo, player: Player, playing: boolean): number | null {
  if (player.left || player.awaySince === null) return null;
  if (!room.started || !playing) return player.awaySince + unattendedGrace;
  const grace = hasConnectedPlayer(room.players) ? attendedGrace : unattendedGrace;
  return Math.max(player.awaySince, room.attendanceChangedAt) + grace;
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
