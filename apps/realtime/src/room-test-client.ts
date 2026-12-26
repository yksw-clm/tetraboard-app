import { randomBytes } from "node:crypto";
import { exports } from "cloudflare:workers";
import { afterEach, expect } from "vitest";
import type { ClientMessage, CreateRoom, Snapshot } from "@tetraboard/protocol";
import { listen } from "./socket-test-client.ts";

const host = "https://example.test";
export const profile = { name: "花子", icon: "cat-1" };
export const settings = { game: {}, clock: { type: "increment", mainMs: 60_000, incrementMs: 0 } };
export const key = () => randomBytes(32).toString("base64url");
const sockets = new Set<WebSocket>();

afterEach(() => {
  for (const socket of sockets) {
    if (socket.readyState === WebSocket.OPEN) socket.close(1000);
  }
  sockets.clear();
});

export function post(input: Partial<CreateRoom> = {}) {
  return exports.default.fetch(host + "/rooms", {
    method: "POST",
    body: JSON.stringify({
      game: "reversi",
      settings,
      seatCount: 2,
      key: key(),
      profile,
      ...input,
    }),
  });
}

export async function create(input: Partial<CreateRoom> = {}) {
  const owner = key();
  const response = await post({ key: owner, ...input });
  expect(response.status).toBe(201);
  const { room } = await response.json<{ room: string }>();
  expect(room).toMatch(/^[A-Za-z0-9_-]{16}$/);
  return { room, owner, stub: exports.Room.getByName(room) };
}

export async function connect(room: string) {
  const response = await exports.default.fetch(host + "/rooms/" + room, {
    headers: { Upgrade: "websocket" },
  });
  expect(response.status).toBe(101);
  const socket = response.webSocket!;
  const client = listen(socket);
  socket.accept();
  sockets.add(socket);
  return client;
}

export async function enter(room: string, id = key()) {
  const client = await connect(room);
  client.send({ type: "enter", key: id });
  return { ...client, initial: await client.snapshot() };
}

type Client = Awaited<ReturnType<typeof enter>>;

export async function readyAll(
  clients: readonly Client[],
  witnesses: readonly Client[] = [],
  settingsVersion = 0,
) {
  const receivers = [...clients, ...witnesses];
  let snapshots: Snapshot[] = [];
  for (const client of clients) {
    client.send({ type: "ready", settingsVersion });
    snapshots = await Promise.all(receivers.map((receiver) => receiver.snapshot()));
  }
  return snapshots;
}

export async function startedSnapshot(client: Client, request: ClientMessage["type"]) {
  const first = await client.message();
  const second = await client.message();
  const [snapshot, rejection] = first.type === "snapshot" ? [first, second] : [second, first];
  expect(rejection).toEqual({ type: "rejected", request, reason: "started" });
  if (snapshot.type !== "snapshot") throw new Error("Expected a snapshot");
  return snapshot;
}

export async function startMatch(
  clients: readonly Client[],
  setNow: (now: number) => void,
  witnesses: readonly Client[] = [],
) {
  const now = Date.now();
  setNow(now - 3_000);
  await readyAll(clients, witnesses);
  setNow(now);
  clients[0].send({ type: "unready" });
  const rejection = { type: "rejected", request: "unready", reason: "started" };
  const snapshots = await Promise.all([
    startedSnapshot(clients[0], "unready"),
    ...[...clients.slice(1), ...witnesses].map((client) => client.snapshot()),
  ]);
  for (const client of clients.slice(1)) {
    client.send({ type: "unready" });
    expect(await client.message()).toEqual(rejection);
  }
  return snapshots;
}
