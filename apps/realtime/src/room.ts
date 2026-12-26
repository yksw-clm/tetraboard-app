import { DurableObject } from "cloudflare:workers";
import type { Context } from "@tetraboard/game-core";
import {
  appendEvents,
  createEventsTable,
  Match,
  matchContext,
  parseSettings,
  type MatchChange,
} from "./match.ts";
import { parseMessage } from "./message.ts";
import type { ClientMessage, ServerMessage, Snapshot } from "@tetraboard/protocol";
import type { Account } from "./account.ts";
import { shuffle } from "./random.ts";
import {
  attend,
  changeSettings,
  hostOf,
  hasPlayers,
  leavesAt,
  nextLeave,
  withPlayers,
  type Player,
  type RoomInfo,
} from "./room-info.ts";

const heartbeatTimeout = 90_000;

type Snapshots = Map<WebSocket, Omit<Snapshot, "now">>;

interface Attachment {
  readonly account: Account | null;
  readonly seenAt: number | null;
  /** つないだあとに席を外された。古い画面の参加で席に戻さない。 */
  readonly removed: boolean;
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

type NewRoom = Pick<RoomInfo, "game" | "settings" | "seatCount"> & {
  readonly players: readonly Pick<Player, "id" | "profile">[];
};

type WaitingMessage = Extract<
  ClientMessage,
  { type: "sit" | "ready" | "unready" | "changeSettings" | "remove" }
>;
type PlayingMessage = Exclude<ClientMessage, WaitingMessage | { type: "enter" }>;
type Reject = (reason: string) => void;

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
    const active = hasPlayers(room);
    const deadline = active ? this.#nextWake(room, match) : null;
    storage.transactionSync(() => {
      if (room !== this.#room) storage.kv.put("room", room);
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
    this.#room = active ? room : undefined;
    this.#match = active ? match : undefined;
  }

  create(room: NewRoom): void {
    if (this.ctx.storage.kv.get("room") !== undefined) throw new Error("Room already exists");
    const now = Date.now();
    this.#save({
      ...room,
      started: false,
      attendanceChangedAt: now,
      settingsVersion: 0,
      lastMemberId: room.players.length,
      startsAt: null,
      players: room.players.map((player, index) => ({
        ...player,
        memberId: index + 1,
        ready: false,
        left: false,
        awaySince: now,
      })),
    });
  }

  fetch(request: Request): Response {
    const { 0: client, 1: server } = new WebSocketPair();
    if (this.#room === undefined) {
      // 休止対応の接続はアップグレード直後の close が正しく終わらない。
      server.accept();
      server.close(4404);
    } else {
      const auth = request.headers.get("tetraboard-auth");
      const account = auth === null ? null : (JSON.parse(decodeURIComponent(auth)) as Account);
      this.ctx.acceptWebSocket(server);
      server.serializeAttachment({ account, seenAt: null, removed: false } satisfies Attachment);
    }
    return new Response(null, { status: 101, webSocket: client });
  }

  #connections(include?: WebSocket): Map<WebSocket, Attachment> {
    const connections = new Map<WebSocket, Attachment>();
    for (const socket of this.ctx.getWebSockets()) {
      if (socket.readyState !== WebSocket.OPEN) continue;
      const member = attachment(socket);
      if (member?.seenAt != null) connections.set(socket, member);
    }
    if (include !== undefined) {
      const member = attachment(include);
      if (member?.seenAt != null) connections.set(include, member);
    }
    return connections;
  }

  #lastSeen(socket: WebSocket, member: Attachment): number {
    return Math.max(
      member.seenAt ?? -Infinity,
      this.ctx.getWebSocketAutoResponseTimestamp(socket)?.getTime() ?? -Infinity,
    );
  }

  #nextWake(room: RoomInfo, match: Match | undefined): number | null {
    const leave = nextLeave(room, match?.ended === false);
    let at = Math.min(
      match?.deadline ?? Infinity,
      leave?.at ?? Infinity,
      room.startsAt ?? Infinity,
    );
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
        if (member.account !== null) present.add(member.account.id);
      } else if (socket !== closing) {
        stale.push(socket);
      }
    }
    const updated = attend(room, present, wallNow, this.#match?.ended);
    if (updated !== room) this.#save(updated);
    for (const socket of stale) this.#close(socket, 4408);
  }

  #snapshots(): Snapshots {
    const room = this.#room;
    const snapshots: Snapshots = new Map();
    if (room === undefined) return snapshots;

    const seats = new Map(room.players.map(({ id }, seat) => [id, seat]));
    const playing = this.#match?.ended === false;
    const host = hostOf(room);
    const players = room.players.map((player) => ({
      memberId: player.memberId,
      host: player === host,
      ready: player.ready,
      profile: player.profile,
      connected: !player.left && player.awaySince === null,
      left: player.left,
      leavesAt: leavesAt(room, player, playing),
    }));
    for (const [socket, { account }] of this.#connections()) {
      const you = account === null ? "spectator" : (seats.get(account.id) ?? "spectator");
      snapshots.set(socket, {
        type: "snapshot",
        game: room.game,
        settings: room.settings,
        settingsVersion: room.settingsVersion,
        startsAt: room.startsAt,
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
    if (
      message === null ||
      member === null ||
      (message.type === "enter") !== (member.seenAt === null)
    ) {
      this.#depart(socket, 4400);
      return;
    }

    const before = this.#snapshots();
    const wallNow = Date.now();
    const context = matchContext(this.#match, wallNow);
    try {
      if (member.seenAt !== null) socket.serializeAttachment({ ...member, seenAt: wallNow });
      this.#attend(wallNow);
      if (message.type === "enter") {
        socket.serializeAttachment({ ...member, seenAt: wallNow } satisfies Attachment);
        const beforeEnter = this.#room;
        this.#attend(wallNow);
        // 観戦者も部屋の退室期限より先に合図の期限を迎えることがある。
        if (beforeEnter !== undefined && this.#room === beforeEnter) this.#save(beforeEnter);
      }
      this.#expire(context, wallNow);
      const room = this.#room;
      if (room === undefined) return;
      if (message.type === "enter") return;
      const seat = room.players.findIndex((player) => player.id === member.account?.id);
      const reject: Reject = (reason) =>
        send(socket, { type: "rejected", request: message.type, reason });
      switch (message.type) {
        case "sit":
        case "ready":
        case "unready":
        case "changeSettings":
        case "remove":
          this.#handleWaiting(message, member, seat, room, wallNow, reject);
          break;
        default:
          this.#handleMember(message, seat, room, context, wallNow, reject);
      }
    } catch (error) {
      console.error("Room WebSocket message processing failed", message.type, error);
      this.#close(socket, 1011);
      this.#attend(wallNow);
    } finally {
      this.#publish(before, wallNow);
    }
  }

  #start(room: RoomInfo, context: Context, wallNow: number): void {
    const players = shuffle(room.players).map((player) => ({ ...player, ready: false }));
    const started = withPlayers({ ...room, started: true }, players, wallNow);
    this.#save(started, Match.start(started, context));
  }

  #expire(context: Context, wallNow: number): void {
    for (let room = this.#room; room !== undefined; room = this.#room) {
      if (room.startsAt !== null && room.startsAt <= wallNow) {
        this.#start(room, context, wallNow);
        continue;
      }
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

  #handleWaiting(
    message: WaitingMessage,
    { account, removed }: Attachment,
    seat: number,
    room: RoomInfo,
    now: number,
    reject: Reject,
  ): void {
    if (room.started) return reject("started");
    const player = room.players[seat];
    switch (message.type) {
      case "sit": {
        if (player !== undefined) return;
        if (account === null) return reject("no_account");
        if (removed) return reject("seat_changed");
        if (room.players.length >= room.seatCount) return reject("full");
        const memberId = room.lastMemberId + 1;
        const players = [
          ...room.players,
          { ...account, memberId, ready: false, left: false, awaySince: null },
        ];
        this.#save(withPlayers({ ...room, lastMemberId: memberId }, players, now));
        break;
      }
      case "ready":
      case "unready": {
        if (player === undefined) return reject("spectator");
        if (message.type === "ready") {
          if (message.memberId !== player.memberId) return reject("seat_changed");
          if (message.settingsVersion !== room.settingsVersion) return reject("settings_changed");
        }
        const ready = message.type === "ready";
        if (player.ready === ready) return;
        const players = [...room.players];
        players[seat] = { ...player, ready };
        this.#save(withPlayers(room, players, now));
        break;
      }
      case "changeSettings": {
        if (!player || hostOf(room) !== player) return reject("not_host");
        const settings = parseSettings(room, message.settings);
        if (settings === null) return reject("invalid_settings");
        const updated = changeSettings(room, settings, now);
        if (updated !== room) this.#save(updated);
        break;
      }
      case "remove": {
        if (!player || hostOf(room) !== player) return reject("not_host");
        const target = room.players.find((candidate) => candidate.memberId === message.memberId);
        if (target === undefined || target.id === player.id) return reject("not_found");
        this.#save(
          withPlayers(
            room,
            room.players.filter((candidate) => candidate !== target),
            now,
          ),
        );
        for (const peer of this.ctx.getWebSockets()) {
          const member = attachment(peer);
          if (member?.account?.id === target.id) {
            peer.serializeAttachment({ ...member, removed: true } satisfies Attachment);
          }
        }
        break;
      }
    }
  }

  #handleMember(
    message: PlayingMessage,
    seat: number,
    room: RoomInfo,
    context: Context,
    wallNow: number,
    reject: Reject,
  ): void {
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
      this.#save(withPlayers(room, players, wallNow, this.#match?.ended), change);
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
      const code =
        attachment(peer)?.account?.id === id ? 1000 : this.#room === undefined ? 4404 : null;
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
