import { applyD1Migrations, type D1Migration } from "cloudflare:test";
import { env, exports } from "cloudflare:workers";
import { afterEach, beforeAll, expect, inject } from "vitest";
import type { ClientMessage, CreateRoom, Profile, Snapshot } from "@tetraboard/protocol";
import { listen } from "./socket-test-client.ts";

export const host = "https://example.test";
export const profile = { name: "花子", icon: "cat-1" };
export const settings = { game: {}, clock: { type: "increment", mainMs: 60_000, incrementMs: 0 } };
declare module "vitest" {
  interface ProvidedContext {
    migrations: D1Migration[];
  }
}

beforeAll(async () => {
  await applyD1Migrations(env.DB, inject("migrations"));
});
const sockets = new Set<WebSocket>();

afterEach(() => {
  for (const socket of sockets) {
    if (socket.readyState === WebSocket.OPEN) socket.close(1000);
  }
  sockets.clear();
});

export async function saveProfile(input: Profile = profile, cookie?: string) {
  const headers = new Headers({ Origin: host });
  if (cookie !== undefined) headers.set("Cookie", cookie);
  const response = await exports.default.fetch(host + "/api/account", {
    method: "PUT",
    headers,
    body: JSON.stringify(input),
  });
  expect(response.status).toBe(cookie === undefined ? 201 : 200);
  return response.headers.get("Set-Cookie")!.split(";")[0];
}

export async function post(input: Partial<CreateRoom> = {}, cookie?: string | null) {
  const headers = new Headers({ Origin: host });
  const session = cookie === undefined ? await saveProfile() : cookie;
  if (session !== null) headers.set("Cookie", session);
  return exports.default.fetch(host + "/api/rooms", {
    method: "POST",
    headers,
    body: JSON.stringify({ game: "reversi", settings, seatCount: 2, ...input }),
  });
}

export async function create(input: Partial<CreateRoom> = {}) {
  const owner = await saveProfile();
  const response = await post(input, owner);
  expect(response.status).toBe(201);
  const { room } = await response.json<{ room: string }>();
  expect(room).toMatch(/^[A-Za-z0-9_-]{16}$/);
  return { room, owner, stub: exports.Room.getByName(room) };
}

export async function connect(room: string, cookie: string | null = null, extra?: HeadersInit) {
  const headers = new Headers(extra);
  headers.set("Origin", host);
  headers.set("Upgrade", "websocket");
  if (cookie !== null) headers.set("Cookie", cookie);
  const response = await exports.default.fetch(host + "/api/rooms/" + room, { headers });
  expect(response.status).toBe(101);
  const socket = response.webSocket!;
  const client = listen(socket);
  socket.accept();
  sockets.add(socket);
  return client;
}

export async function enter(room: string, cookie?: string | null) {
  const client = await connect(room, cookie === undefined ? await saveProfile() : cookie);
  client.send({ type: "enter" });
  return { ...client, initial: await client.snapshot() };
}

type Client = Awaited<ReturnType<typeof enter>>;

export async function readyAll(clients: readonly Client[], witnesses: readonly Client[] = []) {
  const receivers = [...clients, ...witnesses];
  let snapshots: Snapshot[] = [];
  for (const client of clients) {
    client.ready();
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
