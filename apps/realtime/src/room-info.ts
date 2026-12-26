import type { Profile } from "@tetraboard/protocol";

export interface Player {
  readonly id: string;
  readonly memberId: number;
  readonly ready: boolean;
  readonly profile: Profile;
  readonly left: boolean;
  readonly awaySince: number | null;
}

export interface RoomInfo {
  readonly game: string;
  readonly settings: unknown;
  readonly settingsVersion: number;
  readonly lastMemberId: number;
  /** ホストが席から外したアカウント。古い順で、同じ人が何度も入りうる。 */
  readonly removed: readonly string[];
  readonly startsAt: number | null;
  readonly seatCount: number;
  readonly players: readonly Player[];
  readonly started: boolean;
  readonly attendanceChangedAt: number;
}

const countdown = 3_000;
const attendedGrace = 60_000;
const unattendedGrace = 300_000;

export function hasPlayers(room: RoomInfo): boolean {
  return room.players.some(({ left }) => !left);
}

export function hostOf(room: RoomInfo): Player | null {
  let host: Player | null = null;
  for (const player of room.players) {
    if (!player.left && (host === null || player.memberId < host.memberId)) host = player;
  }
  return host;
}

export function changeSettings(room: RoomInfo, settings: unknown, now: number): RoomInfo {
  if (JSON.stringify(settings) === JSON.stringify(room.settings)) return room;
  return withPlayers(
    { ...room, settings, settingsVersion: room.settingsVersion + 1 },
    room.players.map((player) => ({ ...player, ready: false })),
    now,
  );
}

function hasConnectedPlayer(players: readonly Player[]): boolean {
  return players.some(({ left, awaySince }) => !left && awaySince === null);
}

export function withPlayers(
  room: RoomInfo,
  players: readonly Player[],
  now: number,
  ended = false,
): RoomInfo {
  const changed = !ended && hasConnectedPlayer(room.players) !== hasConnectedPlayer(players);
  const canStart =
    !room.started && players.length === room.seatCount && players.every(({ ready }) => ready);
  return {
    ...room,
    players,
    startsAt: canStart ? (room.startsAt ?? now + countdown) : null,
    attendanceChangedAt: changed ? now : room.attendanceChangedAt,
  };
}

export function attend(
  room: RoomInfo,
  present: ReadonlySet<string>,
  now: number,
  ended = false,
): RoomInfo {
  const players = room.players.map((player) => {
    if (player.left) return player;
    const awaySince = present.has(player.id) ? null : (player.awaySince ?? now);
    return awaySince === player.awaySince
      ? player
      : { ...player, awaySince, ready: awaySince === null && player.ready };
  });
  return players.every((player, seat) => player === room.players[seat])
    ? room
    : withPlayers(room, players, now, ended);
}

export function leavesAt(room: RoomInfo, player: Player, playing: boolean): number | null {
  if (player.left || player.awaySince === null) return null;
  if (!room.started) return player.awaySince + unattendedGrace;
  const grace = playing && hasConnectedPlayer(room.players) ? attendedGrace : unattendedGrace;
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
