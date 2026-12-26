import { DurableObject } from "cloudflare:workers";
import type { Context } from "@tetraboard/game-core";
import { appendEvents, createEventsTable, Match, matchContext, type MatchChange } from "./match.ts";
import { parseMessage, type Message } from "./message.ts";
import { parseProfile } from "./profile.ts";
import type { Profile, ServerMessage, Snapshot } from "./protocol.ts";
import { shuffle } from "./random.ts";

interface Player {
  readonly id: string;
  readonly profile: Profile;
  readonly left: boolean;
}

interface RoomInfo {
  readonly game: string;
  readonly settings: unknown;
  readonly seatCount: number;
  readonly players: readonly Player[];
  readonly started: boolean;
}

type StoredRoom = Omit<NewRoom, "players"> & {
  readonly started?: boolean;
  readonly players: readonly (Omit<Player, "left"> & Partial<Pick<Player, "left">>)[];
};

type Snapshots = Map<WebSocket, Omit<Snapshot, "now">>;

interface Attachment {
  readonly id: string;
  readonly enteredAt: number;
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

type NewRoom = Omit<RoomInfo, "started" | "players"> & {
  readonly players: readonly Omit<Player, "left">[];
};

function hasPlayers(room: RoomInfo): boolean {
  return room.players.some(({ left }) => !left);
}

export class Room extends DurableObject {
  #room: RoomInfo | undefined;
  #match: Match | undefined;

  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    const stored = ctx.storage.kv.get<StoredRoom>("room");
    if (stored?.players.some(({ left }) => !left)) {
      this.#room = {
        ...stored,
        started: stored.started ?? false,
        players: stored.players.map((player) => ({ ...player, left: player.left ?? false })),
      };
      if (stored.started) this.#match = Match.load(ctx.storage.sql, stored);
    }
    ctx.setWebSocketAutoResponse(new WebSocketRequestResponsePair("ping", "pong"));
  }

  #save(room: RoomInfo, change?: MatchChange): void {
    const { storage } = this.ctx;
    const match = change?.match ?? this.#match;
    const active = hasPlayers(room);
    const deadline = active ? (match?.deadline ?? null) : null;
    storage.transactionSync(() => {
      if (room !== this.#room) storage.kv.put("room", room);
      // タスク 1 で作成済みのルームにも、開始時に表を用意する。
      if (this.#room === undefined || (room.started && !this.#room.started)) {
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
    this.#save({
      ...room,
      started: false,
      players: room.players.map((player) => ({ ...player, left: false })),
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

  #connections(include?: WebSocket): Map<WebSocket, string> {
    const connections = new Map<WebSocket, string>();
    for (const socket of this.ctx.getWebSockets()) {
      if (socket.readyState !== WebSocket.OPEN) continue;
      const member = attachment(socket);
      if (member !== null) connections.set(socket, member.id);
    }
    // 切断イベントの接続は一覧に残らない場合も、直前の表示では接続中だった。
    if (include !== undefined) {
      const member = attachment(include);
      if (member !== null) connections.set(include, member.id);
    }
    return connections;
  }

  #snapshots(connections: Map<WebSocket, string>): Snapshots {
    const room = this.#room;
    const snapshots = new Map<WebSocket, Omit<Snapshot, "now">>();
    if (room === undefined || connections.size === 0) return snapshots;

    const connected = new Set(connections.values());
    const seats = new Map(room.players.map(({ id }, seat) => [id, seat]));
    const players = room.players.map(({ id, profile, left }) => ({
      profile,
      connected: connected.has(id),
      left,
      leavesAt: null,
    }));
    for (const [socket, id] of connections) {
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

  #publish(before: Snapshots, now = matchContext(this.#match).now): void {
    for (const [socket, snapshot] of this.#snapshots(this.#connections())) {
      if (JSON.stringify(before.get(socket)) !== JSON.stringify(snapshot)) {
        send(socket, { ...snapshot, now });
      }
    }
  }

  webSocketMessage(socket: WebSocket, data: string | ArrayBuffer): void {
    if (socket.readyState !== WebSocket.OPEN) return;
    const room = this.#room;
    if (room === undefined) {
      socket.close(4404);
      return;
    }

    const message = parseMessage(data);
    const member = attachment(socket);
    if (message === null || (message.type === "enter") !== (member === null)) {
      this.#disconnect(socket, 4400);
      return;
    }

    const before = this.#snapshots(this.#connections());
    const context = matchContext(this.#match);
    try {
      if (message.type === "enter") {
        socket.serializeAttachment({ id: message.id, enteredAt: context.now } satisfies Attachment);
      }
      this.#expire(room, context);
      if (message.type === "enter") {
        this.#start(context);
      } else if (member !== null) {
        this.#handleMember(socket, message, member.id, room, context);
        if (message.type === "sit") this.#start(context);
      }
    } catch (error) {
      console.error("Room WebSocket message processing failed", message.type, error);
      this.#disconnect(socket, 1011, undefined, before, context.now);
      return;
    }
    this.#publish(before, context.now);
  }

  #start(context: Context): void {
    const room = this.#room;
    if (room === undefined || room.started || room.players.length !== room.seatCount) return;
    const connected = new Set(this.#connections().values());
    if (!room.players.every(({ id }) => connected.has(id))) return;
    const started = { ...room, started: true, players: shuffle(room.players) };
    this.#save(started, Match.start(started, context));
  }

  #expire(room: RoomInfo, context: Context, alarm = false): void {
    const match = this.#match;
    if (match?.deadline != null && match.deadline <= context.now) {
      this.#save(room, match.expire(context));
    } else if (alarm) {
      this.#save(room);
    }
  }

  alarm(): void {
    const room = this.#room;
    if (room === undefined) return;
    const before = this.#snapshots(this.#connections());
    const context = matchContext(this.#match);
    this.#expire(room, context, true);
    this.#publish(before, context.now);
  }

  #handleMember(
    socket: WebSocket,
    message: Exclude<Message, { type: "enter" }>,
    id: string,
    room: RoomInfo,
    context: Context,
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
      players[seat < 0 ? players.length : seat] = { id, profile, left: false };
      this.#save({ ...room, players });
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
        this.#leave(room, seat, context);
        break;
    }
  }

  #leave(room: RoomInfo, seat: number, context: Context): void {
    const { id } = room.players[seat];
    if (room.started) {
      const players = room.players.map((player, index) =>
        index === seat ? { ...player, left: true } : player,
      );
      const change = room.players[seat].left
        ? undefined
        : this.#match?.withdraw(seat, "left", context);
      this.#save({ ...room, players }, change);
    } else {
      const players = room.players.filter((_, index) => index !== seat);
      if (players.length > 0) {
        this.#save({ ...room, players });
      } else {
        void this.ctx.storage.deleteAll();
        this.#room = undefined;
      }
    }

    for (const peer of this.ctx.getWebSockets()) {
      if (peer.readyState !== WebSocket.OPEN) continue;
      const code = attachment(peer)?.id === id ? 1000 : this.#room === undefined ? 4404 : null;
      if (code !== null) {
        peer.serializeAttachment(null);
        peer.close(code);
      }
    }
  }

  #disconnect(
    socket: WebSocket,
    code: number,
    reason?: string,
    before = this.#snapshots(this.#connections(socket)),
    now?: number,
  ): void {
    socket.serializeAttachment(null);
    socket.close(code, reason);
    this.#publish(before, now);
  }

  webSocketClose(socket: WebSocket, code: number, reason: string): void {
    this.#disconnect(socket, code === 1005 || code === 1006 || code === 1015 ? 1000 : code, reason);
  }

  webSocketError(socket: WebSocket): void {
    this.#disconnect(socket, 1011);
  }
}
