import { DurableObject } from "cloudflare:workers";
import type { Context } from "@tetraboard/game-core";
import { appendEvents, createEventsTable, Match, matchContext, type MatchChange } from "./match.ts";
import { parseMessage, type Message } from "./message.ts";
import { parseProfile } from "./profile.ts";
import type { ServerMessage, Snapshot } from "./protocol.ts";
import { shuffle } from "./random.ts";
import {
  attend,
  hasPlayers,
  leavesAt,
  nextLeave,
  preserveLeaveGrace,
  withPlayers,
  type Player,
  type RoomInfo,
} from "./room-info.ts";

const heartbeatTimeout = 90_000;

type Snapshots = Map<WebSocket, Omit<Snapshot, "now">>;

interface Attachment {
  readonly id: string;
  readonly seenAt: number;
}

function attachment(socket: WebSocket): Attachment | null {
  return socket.deserializeAttachment() as Attachment | null;
}

function send(socket: WebSocket, message: ServerMessage): void {
  try {
    socket.send(JSON.stringify(message));
  } catch {
    // 切断が配信と重なっても、ほかの接続には送る。
  }
}

type NewRoom = Omit<RoomInfo, "started" | "players" | "attendanceChangedAt"> & {
  readonly players: readonly Omit<Player, "left" | "awaySince">[];
};

export class Room extends DurableObject {
  #room: RoomInfo | undefined;
  #match: Match | undefined;

  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    const room = ctx.storage.kv.get<RoomInfo>("room");
    if (room !== undefined && hasPlayers(room)) {
      this.#room = room;
      if (room.started) this.#match = Match.load(ctx.storage.sql, room);
    }
    ctx.setWebSocketAutoResponse(new WebSocketRequestResponsePair("ping", "pong"));
  }

  #save(room: RoomInfo, change?: MatchChange): void {
    const { storage } = this.ctx;
    const match = change?.match ?? this.#match;
    const previous = this.#room;
    // 終局時だけ猶予の起点を切断中の席に引き継ぎ、以後は各席で数える。
    const saved =
      change?.match.ended === true && previous !== undefined && this.#match?.ended === false
        ? preserveLeaveGrace(room, previous.attendanceChangedAt)
        : room;
    const active = hasPlayers(saved);
    const deadline = active ? this.#nextWake(saved, match) : null;
    storage.transactionSync(() => {
      if (saved !== previous) storage.kv.put("room", saved);
      if (this.#room === undefined) {
        createEventsTable(storage.sql);
      }
      if (change !== undefined) appendEvents(storage.sql, change);
      if (deadline === null) {
        void storage.deleteAlarm();
      } else {
        void storage.setAlarm(deadline);
      }
    });
    this.#room = active ? saved : undefined;
    this.#match = active ? match : undefined;
  }

  create(room: NewRoom): void {
    if (this.ctx.storage.kv.get("room") !== undefined) throw new Error("Room already exists");
    const now = Date.now();
    this.#save({
      ...room,
      started: false,
      attendanceChangedAt: now,
      players: room.players.map((player) => ({ ...player, left: false, awaySince: now })),
    });
  }

  fetch(): Response {
    const { 0: client, 1: server } = new WebSocketPair();
    if (this.#room === undefined) {
      // 休止対応の接続はアップグレード直後の close が正しく終わらない。
      server.accept();
      server.close(4404);
    } else {
      this.ctx.acceptWebSocket(server);
    }
    return new Response(null, { status: 101, webSocket: client });
  }

  #connections(include?: WebSocket): Map<WebSocket, Attachment> {
    const connections = new Map<WebSocket, Attachment>();
    for (const socket of this.ctx.getWebSockets()) {
      if (socket.readyState !== WebSocket.OPEN) continue;
      const member = attachment(socket);
      if (member !== null) connections.set(socket, member);
    }
    if (include !== undefined) {
      const member = attachment(include);
      if (member !== null) connections.set(include, member);
    }
    return connections;
  }

  #lastSeen(socket: WebSocket, member: Attachment): number {
    return Math.max(
      member.seenAt,
      this.ctx.getWebSocketAutoResponseTimestamp(socket)?.getTime() ?? -Infinity,
    );
  }

  #nextWake(room: RoomInfo, match: Match | undefined): number | null {
    const leave = nextLeave(room, match?.ended === false);
    let at = Math.min(match?.deadline ?? Infinity, leave?.at ?? Infinity);
    for (const [socket, member] of this.#connections()) {
      at = Math.min(at, this.#lastSeen(socket, member) + heartbeatTimeout);
    }
    return Number.isFinite(at) ? at : null;
  }

  #attend(wallNow: number, closing?: WebSocket): void {
    const room = this.#room;
    if (room === undefined) return;
    const present = new Set<string>();
    const stale: WebSocket[] = [];
    for (const [socket, member] of this.#connections(closing)) {
      if (this.#lastSeen(socket, member) + heartbeatTimeout > wallNow) {
        present.add(member.id);
      } else if (socket !== closing) {
        stale.push(socket);
      }
    }
    const updated = attend(room, present, wallNow);
    if (updated !== room) this.#save(updated);
    for (const socket of stale) this.#close(socket, 4408);
  }

  #snapshots(): Snapshots {
    const room = this.#room;
    const snapshots: Snapshots = new Map();
    if (room === undefined) return snapshots;

    const seats = new Map(room.players.map(({ id }, seat) => [id, seat]));
    const playing = this.#match?.ended === false;
    const players = room.players.map((player) => ({
      profile: player.profile,
      connected: !player.left && player.awaySince === null,
      left: player.left,
      leavesAt: leavesAt(room, player, playing),
    }));
    for (const [socket, { id }] of this.#connections()) {
      const you = seats.get(id) ?? "spectator";
      snapshots.set(socket, {
        type: "snapshot",
        game: room.game,
        settings: room.settings,
        seatCount: room.seatCount,
        players,
        you,
        match: this.#match?.snapshot(you) ?? null,
      });
    }
    return snapshots;
  }

  #publish(before: Snapshots, wallNow: number): void {
    for (const [socket, snapshot] of this.#snapshots()) {
      if (JSON.stringify(before.get(socket)) !== JSON.stringify(snapshot)) {
        const now = this.#match?.snapshotTime(snapshot.match?.view, wallNow) ?? wallNow;
        send(socket, { ...snapshot, now });
      }
    }
  }

  webSocketMessage(socket: WebSocket, data: string | ArrayBuffer): void {
    if (socket.readyState !== WebSocket.OPEN) return;
    if (this.#room === undefined) {
      this.#close(socket, 4404);
      return;
    }

    const message = parseMessage(data);
    const member = attachment(socket);
    if (message === null || (message.type === "enter") !== (member === null)) {
      this.#depart(socket, 4400);
      return;
    }

    const before = this.#snapshots();
    const wallNow = Date.now();
    const context = matchContext(this.#match, wallNow);
    try {
      if (member !== null) socket.serializeAttachment({ ...member, seenAt: wallNow });
      this.#attend(wallNow);
      if (message.type === "enter") {
        socket.serializeAttachment({ id: message.id, seenAt: wallNow } satisfies Attachment);
        const beforeEnter = this.#room;
        this.#attend(wallNow);
        // 観戦者も部屋の退室期限より先に合図の期限を迎えることがある。
        if (beforeEnter !== undefined && this.#room === beforeEnter) this.#save(beforeEnter);
      }
      this.#expire(context, wallNow);
      const room = this.#room;
      if (room === undefined) return;
      if (message.type === "enter") {
        this.#startIfReady(room, context, wallNow);
      } else if (member !== null) {
        this.#handleMember(socket, message, member.id, room, context, wallNow);
      }
    } catch (error) {
      console.error("Room WebSocket message processing failed", message.type, error);
      this.#close(socket, 1011);
      this.#attend(wallNow);
    } finally {
      this.#publish(before, wallNow);
    }
  }

  #startIfReady(room: RoomInfo, context: Context, wallNow: number): boolean {
    if (room.started || room.players.length !== room.seatCount) return false;
    if (!room.players.every(({ awaySince }) => awaySince === null)) return false;
    const started = { ...withPlayers(room, shuffle(room.players), wallNow), started: true };
    this.#save(started, Match.start(started, context));
    return true;
  }

  #expire(context: Context, wallNow: number): void {
    for (let room = this.#room; room !== undefined; room = this.#room) {
      const match = this.#match;
      const leave = nextLeave(room, match?.ended === false);
      const deadline = match?.deadline ?? Infinity;
      if (match !== undefined && deadline <= context.now && deadline <= (leave?.at ?? Infinity)) {
        this.#save(room, match.expire(context));
      } else if (leave !== null && leave.at <= wallNow) {
        this.#leave(room, leave.seat, "disconnected", context, wallNow, leave.at);
      } else {
        return;
      }
    }
  }

  alarm(): void {
    if (this.#room === undefined) return;
    const before = this.#snapshots();
    const wallNow = Date.now();
    const context = matchContext(this.#match, wallNow);
    try {
      this.#attend(wallNow);
      this.#expire(context, wallNow);
      if (this.#room !== undefined) this.#save(this.#room);
    } finally {
      this.#publish(before, wallNow);
    }
  }

  #handleMember(
    socket: WebSocket,
    message: Exclude<Message, { type: "enter" }>,
    id: string,
    room: RoomInfo,
    context: Context,
    wallNow: number,
  ): void {
    const seat = room.players.findIndex((player) => player.id === id);
    const reject = (reason: string) =>
      send(socket, { type: "rejected", request: message.type, reason });
    if (message.type === "sit") {
      if (room.started) return reject("started");
      const profile = parseProfile(message.profile);
      if (profile === null) return reject("invalid_profile");
      if (seat < 0 && room.players.length >= room.seatCount) return reject("full");
      const players = [...room.players];
      players[seat < 0 ? players.length : seat] = { id, profile, left: false, awaySince: null };
      const seated = withPlayers(room, players, wallNow);
      // 着席だけを先に保存すると、開始の保存に失敗したとき満席のまま始まらない。
      if (!this.#startIfReady(seated, context, wallNow)) this.#save(seated);
      return;
    }

    if (seat < 0) return reject("spectator");
    const player = room.players[seat];
    const match = this.#match;
    switch (message.type) {
      case "act": {
        if (match === undefined) return reject("not_playing");
        if (player.left) return reject("not_your_turn");
        const result = match.act({ seat, turn: message.turn, action: message.action }, context);
        if ("reason" in result) return reject(result.reason);
        this.#save(room, result);
        break;
      }
      case "resign":
        if (match === undefined || match.ended || player.left) return reject("not_playing");
        this.#save(room, match.withdraw(seat, "resigned", context));
        break;
      case "leave":
        if (room.started && !message.started) return reject("started");
        this.#leave(room, seat, "left", context, wallNow);
        break;
    }
  }

  #leave(
    room: RoomInfo,
    seat: number,
    reason: "left" | "disconnected",
    context: Context,
    wallNow: number,
    dueAt?: number,
  ): void {
    const { id } = room.players[seat];
    if (room.started) {
      const players = room.players.map((player, index) =>
        index === seat ? { ...player, left: true } : player,
      );
      const change = room.players[seat].left
        ? undefined
        : this.#match?.withdraw(seat, reason, context, dueAt);
      this.#save(withPlayers(room, players, wallNow), change);
    } else {
      const players = room.players.filter((_, index) => index !== seat);
      if (players.length > 0) {
        this.#save(withPlayers(room, players, wallNow));
      } else {
        void this.ctx.storage.deleteAll();
        this.#room = undefined;
      }
    }

    for (const peer of this.ctx.getWebSockets()) {
      if (peer.readyState !== WebSocket.OPEN) continue;
      const code = attachment(peer)?.id === id ? 1000 : this.#room === undefined ? 4404 : null;
      if (code !== null) {
        this.#close(peer, code);
      }
    }
  }

  #close(socket: WebSocket, code: number, reason?: string): void {
    socket.serializeAttachment(null);
    socket.close(code, reason);
  }

  #depart(socket: WebSocket, code: number, reason?: string): void {
    const before = this.#snapshots();
    const wallNow = Date.now();
    const context = matchContext(this.#match, wallNow);
    try {
      this.#attend(wallNow, socket);
      this.#expire(context, wallNow);
    } finally {
      try {
        this.#close(socket, code, reason);
        this.#attend(wallNow);
      } finally {
        this.#publish(before, wallNow);
      }
    }
  }

  webSocketClose(socket: WebSocket, code: number, reason: string): void {
    this.#depart(socket, code === 1005 || code === 1006 || code === 1015 ? 1000 : code, reason);
  }

  webSocketError(socket: WebSocket): void {
    this.#depart(socket, 1011);
  }
}
