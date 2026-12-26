import { execFileSync } from "node:child_process";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { URL, fileURLToPath } from "node:url";
import { cloudflare } from "@cloudflare/vite-plugin";
import type { ClockedView } from "@tetraboard/clock";
import { legalMoves, type ReversiTypes } from "@tetraboard/reversi/rules";
import { createServer } from "vite";
import { expect, it, onTestFinished } from "vitest";
import type { CreateRoom } from "@tetraboard/protocol";
import { listen } from "./socket-test-client.ts";

it("実際の WebSocket で作成、終局、退室、再接続まで通る", async () => {
  const root = fileURLToPath(new URL("..", import.meta.url));
  const path = await mkdtemp(join(tmpdir(), "tetraboard-realtime-"));
  onTestFinished(() => rm(path, { recursive: true, force: true }));
  execFileSync("pnpm", ["run", "migrate:local", "--persist-to", path], {
    cwd: root,
    stdio: "pipe",
  });
  const server = await createServer({
    root,
    configFile: false,
    plugins: [cloudflare({ persistState: { path }, inspectorPort: false })],
    server: { host: "127.0.0.1", port: 0, ws: false },
  });
  const sockets = new Set<WebSocket>();
  onTestFinished(async () => {
    for (const socket of sockets) socket.close();
    await server.close();
  });
  await server.listen();
  const address = server.httpServer?.address();
  if (address == null || typeof address === "string") throw new Error("No TCP address");

  const { port } = address;
  const host = `http://127.0.0.1:${port}`;
  const profile = { name: "花子", icon: "cat" };
  async function account(name: string) {
    const response = await fetch(host + "/api/account", {
      method: "PUT",
      headers: { Origin: host },
      body: JSON.stringify({ ...profile, name }),
    });
    expect(response.status).toBe(201);
    return response.headers.get("Set-Cookie")!.split(";")[0];
  }
  const owner = await account(profile.name);
  const response = await fetch(host + "/api/rooms", {
    headers: { Origin: host, Cookie: owner },
    method: "POST",
    body: JSON.stringify({
      game: "reversi",
      settings: { game: {}, clock: { type: "increment", mainMs: 60_000, incrementMs: 0 } },
      seatCount: 2,
    } satisfies CreateRoom),
  });
  expect(response.status).toBe(201);
  const { room } = (await response.json()) as { room: string };

  // このテストは Node.js で動くため、WebSocket の生成時にヘッダーを指定できる。
  const NodeWebSocket = WebSocket as typeof WebSocket & {
    new (url: string, options: { headers: Headers }): WebSocket;
  };
  function connect(cookie?: string) {
    const headers = new Headers({ Origin: host });
    if (cookie !== undefined) headers.set("Cookie", cookie);
    const socket = new NodeWebSocket(`ws://127.0.0.1:${port}/api/rooms/${room}`, { headers });
    sockets.add(socket);
    return listen(socket);
  }

  async function enter(cookie?: string) {
    const client = connect(cookie);
    await new Promise<void>((resolve, reject) => {
      client.socket.addEventListener("open", () => resolve(), { once: true });
      client.socket.addEventListener("error", reject, { once: true });
    });
    client.send({ type: "enter" });
    return { ...client, initial: await client.snapshot() };
  }

  const first = await enter(owner);
  const second = await enter(await account("次郎"));
  const observer = await enter();
  expect(first.initial.you).toBe(0);
  expect(observer.initial.you).toBe("spectator");
  second.send({ type: "sit" });
  const players = [first, second];
  const receivers = [...players, observer];
  let snapshots = await Promise.all(receivers.map((client) => client.snapshot()));
  for (const client of players) {
    client.ready();
    snapshots = await Promise.all(receivers.map((receiver) => receiver.snapshot()));
  }
  expect(snapshots[0]).toMatchObject({ match: null, startsAt: expect.any(Number) });
  snapshots = await Promise.all(receivers.map((receiver) => receiver.snapshot()));
  expect(snapshots[0].match).not.toBeNull();
  function view() {
    return snapshots[2].match?.view as ClockedView<ReversiTypes>;
  }
  let moves = 0;
  while (view().game.turn !== null) {
    const actor = snapshots.findIndex((snapshot) => snapshot.match?.turn != null);
    expect(actor).toBeGreaterThanOrEqual(0);
    expect(actor).toBeLessThan(players.length);
    const { seat, number } = view().game.turn!;
    const legal = legalMoves(view().game.board, seat);
    expect(legal.length).toBeGreaterThan(0);
    players[actor].send({ type: "act", turn: number, action: { square: legal[0] } });
    snapshots = await Promise.all(receivers.map((client) => client.snapshot()));
    expect(++moves).toBeLessThanOrEqual(60);
  }
  expect(view().game.outcome).not.toBeNull();
  expect(view().game.withdrawn).toBeNull();
  first.send({ type: "leave", started: true });
  await first.closed(1000);
  await Promise.all([second.snapshot(), observer.snapshot()]);
  second.send({ type: "leave", started: true });
  await Promise.all([second.closed(1000), observer.closed(4404)]);
  await connect().closed(4404);
}, 30_000);
