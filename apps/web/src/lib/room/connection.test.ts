import type { ServerMessage, Snapshot } from "@tetraboard/protocol";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { connectRoom, type ConnectionStatus, type RoomConnection } from "./connection.ts";

const room = "Abcdef0123456789";
const snapshot: Snapshot = {
  type: "snapshot",
  now: 0,
  game: "reversi",
  settings: {},
  seatCount: 2,
  settingsVersion: 0,
  removals: 0,
  startsAt: null,
  players: [],
  you: "spectator",
  match: null,
};
const enter = JSON.stringify({ type: "enter" });
const ready = { type: "ready", settingsVersion: 0, memberId: 1 } as const;

class Socket extends EventTarget {
  static readonly OPEN = 1;
  readyState = 0;
  readonly sent: string[] = [];

  constructor(readonly url: URL) {
    super();
    sockets.push(this);
  }

  open() {
    this.readyState = Socket.OPEN;
    this.dispatchEvent(new Event("open"));
  }

  receive(data = JSON.stringify(snapshot)) {
    this.dispatchEvent(new MessageEvent("message", { data }));
  }

  send(data: string) {
    this.sent.push(data);
  }

  close(code = 1000) {
    this.readyState = 3;
    this.dispatchEvent(new CloseEvent("close", { code }));
  }
}

const sockets: Socket[] = [];
const documentEvents = Object.assign(new EventTarget(), { visibilityState: "visible" });
const windowEvents = new EventTarget();
let cleanup: RoomConnection | undefined;

beforeEach(() => {
  vi.useFakeTimers();
  vi.spyOn(Math, "random").mockReturnValue(0.5);
  vi.stubGlobal("WebSocket", Socket);
  vi.stubGlobal("document", documentEvents);
  vi.stubGlobal("window", windowEvents);
  vi.stubGlobal("location", new URL("https://example.test/rooms/" + room));
});

afterEach(() => {
  cleanup?.close();
  cleanup = undefined;
  sockets.length = 0;
  documentEvents.visibilityState = "visible";
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  vi.useRealTimers();
});

function connect() {
  const status = vi.fn<(status: ConnectionStatus) => void>();
  const receive = vi.fn<(message: ServerMessage) => void>();
  const connection = connectRoom({ room, status, receive });
  cleanup = connection;
  expect(sockets).toHaveLength(1);
  return { connection, status, receive, socket: sockets[0] };
}

test("最初の全体を受けてから操作を送れ、切断前の操作は再送しない", () => {
  const { connection, status, receive, socket } = connect();
  expect(socket.url.href).toBe("wss://example.test/api/rooms/" + room);
  expect(connection.send({ type: "sit", removals: 0 })).toBe(false);
  socket.open();
  expect(socket.sent).toEqual([enter]);
  expect(status.mock.calls).toEqual([["connecting"]]);
  socket.receive();
  expect(receive).toHaveBeenCalledExactlyOnceWith(snapshot);
  expect(status).toHaveBeenLastCalledWith("open");
  expect(connection.send(ready)).toBe(true);
  expect(socket.sent).toEqual([enter, JSON.stringify(ready)]);

  socket.close(1006);
  expect(connection.send(ready)).toBe(false);
  vi.advanceTimersByTime(500);
  sockets[1].open();
  sockets[1].receive();
  expect(sockets[1].sent).toEqual([enter]);
});

test("初回の全体を10秒待って接続を捨てる", () => {
  const { socket, status, receive } = connect();
  socket.open();
  socket.receive(JSON.stringify({ type: "rejected", request: "sit", reason: "full" }));
  vi.advanceTimersByTime(9_999);
  expect(socket.readyState).toBe(Socket.OPEN);
  vi.advanceTimersByTime(1);
  expect(socket.readyState).toBe(3);
  expect(status).toHaveBeenLastCalledWith("reconnecting");
  receive.mockClear();
  socket.receive();
  expect(receive).not.toHaveBeenCalled();
  vi.advanceTimersByTime(500);
  expect(sockets).toHaveLength(2);
});

test("全体を受信しても pong が5秒以内に届かなければ接続し直す", () => {
  const { socket, receive } = connect();
  socket.open();
  socket.receive();
  vi.advanceTimersByTime(19_999);
  expect(socket.sent).toEqual([enter]);
  vi.advanceTimersByTime(1);
  expect(socket.sent).toEqual([enter, "ping"]);
  socket.receive("pong");
  expect(receive).toHaveBeenCalledTimes(1);
  vi.advanceTimersByTime(20_000);
  socket.receive();
  expect(receive).toHaveBeenCalledTimes(2);
  vi.advanceTimersByTime(4_999);
  expect(socket.readyState).toBe(Socket.OPEN);
  vi.advanceTimersByTime(1);
  expect(socket.readyState).toBe(3);
  vi.advanceTimersByTime(500);
  expect(sockets).toHaveLength(2);
});

test("再試行間隔を0.5秒から8秒まで延ばし、全体を受けたら元に戻す", () => {
  const { status } = connect();
  for (const delay of [500, 1_000, 2_000, 4_000, 8_000, 8_000]) {
    const count = sockets.length;
    sockets[count - 1].close(4408);
    expect(status).toHaveBeenLastCalledWith("reconnecting");
    vi.advanceTimersByTime(delay - 1);
    expect(sockets).toHaveLength(count);
    vi.advanceTimersByTime(1);
    expect(sockets).toHaveLength(count + 1);
  }
  const last = sockets.at(-1)!;
  last.open();
  last.receive();
  last.close(1006);
  vi.advanceTimersByTime(500);
  expect(sockets).toHaveLength(8);
});

test.each([
  [0, 375],
  [0.999, 624],
])("乱数が%sの再試行間隔", (random, delay) => {
  vi.mocked(Math.random).mockReturnValue(random);
  const { socket } = connect();
  socket.close(1006);
  vi.advanceTimersByTime(delay - 1);
  expect(sockets).toHaveLength(1);
  vi.advanceTimersByTime(1);
  expect(sockets).toHaveLength(2);
});

test.each([
  [1000, "left"],
  [4400, "outdated"],
  [4404, "gone"],
])("%s で閉じたら通信が戻っても再接続しない", async (code, terminal) => {
  const { connection, socket, status } = connect();
  socket.open();
  socket.receive();
  socket.close(code);
  documentEvents.dispatchEvent(new Event("visibilitychange"));
  windowEvents.dispatchEvent(new Event("online"));
  vi.advanceTimersByTime(60_000);
  expect(status).toHaveBeenLastCalledWith(terminal);
  expect(sockets).toHaveLength(1);
  await expect(connection.reconnect()).resolves.toBeNull();
  expect(vi.getTimerCount()).toBe(0);
});

test.each(["visibilitychange", "online"])("%s で合図か再接続をすぐ行う", (event) => {
  const { socket } = connect();
  const target = event === "online" ? windowEvents : documentEvents;
  socket.open();
  socket.receive();
  documentEvents.visibilityState = "hidden";
  documentEvents.dispatchEvent(new Event("visibilitychange"));
  expect(socket.sent).toEqual([enter]);
  documentEvents.visibilityState = "visible";
  target.dispatchEvent(new Event(event));
  expect(socket.sent).toEqual([enter, "ping"]);

  socket.close(1006);
  target.dispatchEvent(new Event(event));
  expect(sockets).toHaveLength(2);
  vi.advanceTimersByTime(500);
  expect(sockets).toHaveLength(2);
});

test("手動のつなぎ直しは古い接続を捨て、新しい接続が開いた時点で成功する", async () => {
  const { connection, socket, status, receive } = connect();
  const opened = connection.reconnect();
  expect(socket.readyState).toBe(3);
  socket.open();
  socket.receive();
  socket.close(4404);
  expect(socket.sent).toEqual([]);
  expect(receive).not.toHaveBeenCalled();
  expect(status).toHaveBeenLastCalledWith("reconnecting");

  sockets[1].open();
  const manual = (await opened)!;
  expect(sockets[1].sent).toEqual([enter]);
  expect(status).toHaveBeenLastCalledWith("reconnecting");
  sockets[1].receive();
  await expect(manual.ready).resolves.toBe(true);
  expect(receive).toHaveBeenCalledExactlyOnceWith(snapshot);
  expect(status).toHaveBeenLastCalledWith("open");
  expect(manual.send(ready)).toBe(true);
  expect(sockets[1].sent).toEqual([enter, JSON.stringify(ready)]);

  sockets[1].close(1006);
  vi.advanceTimersByTime(500);
  sockets[2].open();
  sockets[2].receive();
  expect(manual.send(ready)).toBe(false);
  expect(sockets[2].sent).toEqual([enter]);
});

test.each(["timeout", "disconnect"])(
  "手動の接続が %s で開かなければ自動でつなぎ直す",
  async (failure) => {
    const { connection } = connect();
    const opened = connection.reconnect();
    if (failure === "timeout") vi.advanceTimersByTime(10_000);
    else sockets[1].close(1006);
    await expect(opened).resolves.toBeNull();
    vi.advanceTimersByTime(500);
    sockets[2].open();
    expect(sockets[2].sent).toEqual([enter]);
  },
);

test("close で接続・イベント・時計を片付け、開くのを待つ処理を終える", async () => {
  const { connection, receive, status } = connect();
  const opened = connection.reconnect();
  const current = sockets[1];
  connection.close();
  await expect(opened).resolves.toBeNull();
  expect(current.readyState).toBe(3);
  expect(vi.getTimerCount()).toBe(0);
  status.mockClear();
  current.open();
  current.receive();
  windowEvents.dispatchEvent(new Event("online"));
  documentEvents.dispatchEvent(new Event("visibilitychange"));
  expect(current.sent).toEqual([]);
  expect(sockets).toHaveLength(2);
  expect(receive).not.toHaveBeenCalled();
  expect(status).not.toHaveBeenCalled();
});

test.each(["切断", "時間切れ", "4404", "再度の reconnect", "close"])(
  "全体の前に %s で手動の接続を失ったら、その接続からは送れない",
  async (failure) => {
    const { connection, status, receive } = connect();
    const opened = connection.reconnect();
    sockets[1].open();
    const manual = (await opened)!;

    switch (failure) {
      case "切断":
        sockets[1].close(1006);
        break;
      case "時間切れ":
        vi.advanceTimersByTime(10_000);
        break;
      case "4404":
        sockets[1].close(4404);
        break;
      case "再度の reconnect":
        void connection.reconnect();
        break;
      case "close":
        connection.close();
        break;
    }

    await expect(manual.ready).resolves.toBe(false);
    expect(manual.send(ready)).toBe(false);
    expect(sockets[1].sent).toEqual([enter]);
    expect(receive).not.toHaveBeenCalled();

    vi.advanceTimersByTime(500);
    const retries = failure !== "4404" && failure !== "close";
    const states =
      failure === "4404" ? ["connecting", "reconnecting", "gone"] : ["connecting", "reconnecting"];
    expect(status.mock.calls.map(([value]) => value)).toEqual(states);
    expect(sockets).toHaveLength(retries ? 3 : 2);
    const next = sockets.at(2);
    next?.open();
    next?.receive();
    expect(manual.send(ready)).toBe(false);
    expect(next?.sent).toEqual(retries ? [enter] : undefined);
  },
);

test("最初の全体を receive に渡し終える前に閉じたら ready は false", async () => {
  const { connection, receive } = connect();
  const opened = connection.reconnect();
  sockets[1].open();
  const manual = (await opened)!;
  receive.mockImplementationOnce(() => connection.close());

  sockets[1].receive();

  await expect(manual.ready).resolves.toBe(false);
});

test("合図の応答を待つ間に切れても、その期限に次の接続は閉じない", () => {
  const { connection, socket } = connect();
  socket.open();
  socket.receive();
  vi.advanceTimersByTime(20_000);
  expect(socket.sent).toEqual([enter, "ping"]);
  socket.close(1006);
  vi.advanceTimersByTime(500);
  const next = sockets[1];
  next.open();
  next.receive();

  vi.advanceTimersByTime(4_500);

  expect(connection.send(ready)).toBe(true);
  expect(next.sent).toEqual([enter, JSON.stringify(ready)]);
});

test("再試行を待つ間に close したら新しい接続を開かない", () => {
  const { connection, socket } = connect();
  socket.close(1006);

  connection.close();
  vi.advanceTimersByTime(500);

  expect(sockets).toHaveLength(1);
});

test("WebSocket が開いても全体の前は操作を送れない", async () => {
  const { connection } = connect();
  const opened = connection.reconnect();
  const socket = sockets[1];
  socket.open();
  const manual = (await opened)!;

  expect(connection.send(ready)).toBe(false);
  expect(manual.send(ready)).toBe(false);
  expect(socket.sent).toEqual([enter]);
});

test("前面への復帰が重なっても最初の合図の応答期限で接続を捨てる", () => {
  const { socket } = connect();
  socket.open();
  socket.receive();
  documentEvents.dispatchEvent(new Event("visibilitychange"));
  vi.advanceTimersByTime(4_000);
  documentEvents.visibilityState = "hidden";
  documentEvents.dispatchEvent(new Event("visibilitychange"));
  documentEvents.visibilityState = "visible";
  documentEvents.dispatchEvent(new Event("visibilitychange"));
  expect(socket.sent).toEqual([enter, "ping", "ping"]);

  vi.advanceTimersByTime(1_000);

  expect(socket.readyState).toBe(3);
});
