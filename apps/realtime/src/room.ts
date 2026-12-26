import { DurableObject } from "cloudflare:workers";
import { keyId } from "./key.ts";
import { parseProfile } from "./profile.ts";
import type { ClientMessage, Profile, ServerMessage, Snapshot } from "./protocol.ts";

interface Player {
  readonly id: string;
  readonly profile: Profile;
}

interface RoomInfo {
  readonly game: string;
  readonly settings: unknown;
  readonly seatCount: number;
  readonly players: readonly Player[];
}

type Snapshots = Map<WebSocket, Omit<Snapshot, "now">>;

interface Attachment {
  readonly id: string;
}

type Message =
  | Exclude<ClientMessage, { type: "enter" | "sit" }>
  | { readonly type: "enter"; readonly id: string }
  | { readonly type: "sit"; readonly profile: unknown };

function parseMessage(data: string | ArrayBuffer): Message | null {
  if (typeof data !== "string" || data.length > 4096) return null;
  let input: unknown;
  try {
    input = JSON.parse(data);
  } catch {
    return null;
  }
  if (input === null || typeof input !== "object" || !("type" in input)) return null;
  switch (input.type) {
    case "enter": {
      const id = "key" in input ? keyId(input.key) : null;
      return id === null ? null : { type: "enter", id };
    }
    case "sit":
      return { type: "sit", profile: "profile" in input ? input.profile : undefined };
    case "leave":
      return { type: "leave" };
    default:
      return null;
  }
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

export class Room extends DurableObject {
  #room: RoomInfo | undefined;

  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    this.#room = ctx.storage.kv.get<RoomInfo>("room");
    ctx.setWebSocketAutoResponse(new WebSocketRequestResponsePair("ping", "pong"));
  }

  #save(room: RoomInfo): void {
    this.ctx.storage.transactionSync(() => this.ctx.storage.kv.put("room", room));
    this.#room = room;
  }

  create(room: RoomInfo): void {
    if (this.#room !== undefined) throw new Error("Room already exists");
    this.#save(room);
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
    const players = room.players.map(({ id, profile }) => ({
      profile,
      connected: connected.has(id),
      leavesAt: null,
    }));
    for (const [socket, id] of connections) {
      snapshots.set(socket, {
        type: "snapshot",
        game: room.game,
        settings: room.settings,
        seatCount: room.seatCount,
        players,
        you: seats.get(id) ?? "spectator",
        match: null,
      });
    }
    return snapshots;
  }

  #publish(before: Snapshots): void {
    const now = Date.now();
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
    try {
      if (message.type === "enter") {
        socket.serializeAttachment({ id: message.id } satisfies Attachment);
      } else if (member !== null) {
        this.#handleMember(socket, message, member.id, room);
      }
    } catch (error) {
      console.error("Room WebSocket message processing failed", message.type, error);
      this.#disconnect(socket, 1011);
      return;
    }
    this.#publish(before);
  }

  #handleMember(
    socket: WebSocket,
    message: Exclude<Message, { type: "enter" }>,
    id: string,
    room: RoomInfo,
  ): void {
    const seat = room.players.findIndex((player) => player.id === id);
    if (message.type === "sit") {
      const profile = parseProfile(message.profile);
      if (profile === null) {
        send(socket, { type: "rejected", request: "sit", reason: "invalid_profile" });
        return;
      }
      if (seat < 0 && room.players.length >= room.seatCount) {
        send(socket, { type: "rejected", request: "sit", reason: "full" });
        return;
      }
      const players = [...room.players];
      players[seat < 0 ? players.length : seat] = { id, profile };
      this.#save({ ...room, players });
      return;
    }

    if (seat < 0) {
      send(socket, { type: "rejected", request: "leave", reason: "spectator" });
      return;
    }

    const players = room.players.filter((player) => player.id !== id);
    if (players.length === 0) {
      void this.ctx.storage.deleteAll();
      this.#room = undefined;
    } else {
      this.#save({ ...room, players });
    }

    for (const peer of this.ctx.getWebSockets()) {
      if (peer.readyState !== WebSocket.OPEN) continue;
      if (attachment(peer)?.id === id) {
        peer.close(1000);
      } else if (players.length === 0) {
        peer.close(4404);
      }
    }
  }

  #disconnect(socket: WebSocket, code: number, reason?: string): void {
    const before = this.#snapshots(this.#connections(socket));
    socket.serializeAttachment(null);
    socket.close(code, reason);
    this.#publish(before);
  }

  webSocketClose(socket: WebSocket, code: number, reason: string): void {
    this.#disconnect(socket, code === 1005 || code === 1006 || code === 1015 ? 1000 : code, reason);
  }

  webSocketError(socket: WebSocket): void {
    this.#disconnect(socket, 1011);
  }
}
