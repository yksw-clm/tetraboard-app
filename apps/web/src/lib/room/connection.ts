import type { ClientMessage, ServerMessage } from "@tetraboard/protocol";

export type ConnectionStatus =
  | "connecting"
  | "open"
  | "reconnecting"
  | "left"
  | "gone"
  | "outdated";

export interface RoomConnection {
  /** 接続できていない間の操作を持ち越すと、古い席や設定に対して送ることになる。 */
  send(message: Exclude<ClientMessage, { type: "enter" }>): boolean;
  reconnect(): Promise<boolean>;
  close(): void;
}

export function connectRoom(options: {
  room: string;
  receive(message: ServerMessage): void;
  status(status: ConnectionStatus): void;
}): RoomConnection {
  const url = new URL("/api/rooms/" + options.room, location.href);
  url.protocol = location.protocol === "https:" ? "wss:" : "ws:";

  const events = new AbortController();
  let status: ConnectionStatus | undefined;
  let retryDelay = 500;
  let retryTimer: ReturnType<typeof setTimeout> | undefined;
  let current: { socket: WebSocket; ping(): void; dispose(): void } | undefined;

  function publish(next: ConnectionStatus) {
    if (status === next) return;
    status = next;
    options.status(next);
  }

  function close() {
    events.abort();
    clearTimeout(retryTimer);
    current?.dispose();
    current = undefined;
  }

  function retry() {
    current?.dispose();
    current = undefined;
    const delay = retryDelay * (0.75 + Math.random() * 0.5);
    retryDelay = Math.min(retryDelay * 2, 8_000);
    retryTimer = setTimeout(() => start(), delay);
    // 手動で開いた接続を全体の前に失ったら、次の接続に着席を持ち越さないよう知らせる。
    status = "reconnecting";
    options.status(status);
  }

  function start(opened?: (ok: boolean) => void) {
    clearTimeout(retryTimer);
    current?.dispose();

    const socket = new WebSocket(url);
    const listeners = new AbortController();
    const listenerOptions = { signal: listeners.signal };
    let waitingForSnapshot = true;
    const snapshotTimer = setTimeout(retry, 10_000);
    let heartbeat: ReturnType<typeof setInterval> | undefined;
    let responseTimer: ReturnType<typeof setTimeout> | undefined;

    function ping() {
      socket.send("ping");
      // 前面復帰が重なっても、すでに待っている応答の期限は延ばさない。
      responseTimer ??= setTimeout(retry, 5_000);
    }

    current = {
      socket,
      ping,
      dispose() {
        listeners.abort();
        clearTimeout(snapshotTimer);
        clearInterval(heartbeat);
        clearTimeout(responseTimer);
        opened?.(false);
        socket.close();
      },
    };

    socket.addEventListener(
      "open",
      () => {
        socket.send(JSON.stringify({ type: "enter" } satisfies ClientMessage));
        opened?.(true);
        opened = undefined;
        heartbeat = setInterval(ping, 20_000);
      },
      listenerOptions,
    );

    socket.addEventListener(
      "message",
      ({ data }) => {
        clearTimeout(responseTimer);
        responseTimer = undefined;
        if (data === "pong" || typeof data !== "string") return;
        let message: ServerMessage | null;
        try {
          message = JSON.parse(data) as ServerMessage | null;
        } catch {
          return;
        }
        if (message?.type === "snapshot" && waitingForSnapshot) {
          waitingForSnapshot = false;
          clearTimeout(snapshotTimer);
          retryDelay = 500;
          publish("open");
        }
        if (
          current?.socket === socket &&
          (message?.type === "snapshot" || message?.type === "rejected")
        ) {
          options.receive(message);
        }
      },
      listenerOptions,
    );

    socket.addEventListener(
      "close",
      ({ code }) => {
        const terminal =
          code === 1000 ? "left" : code === 4400 ? "outdated" : code === 4404 ? "gone" : undefined;
        if (terminal === undefined) {
          retry();
        } else {
          close();
          publish(terminal);
        }
      },
      listenerOptions,
    );

    publish(status === undefined ? "connecting" : "reconnecting");
  }

  function wake() {
    if (current === undefined) start();
    else if (current.socket.readyState === WebSocket.OPEN) current.ping();
  }

  window.addEventListener("online", wake, { signal: events.signal });
  document.addEventListener(
    "visibilitychange",
    () => {
      if (document.visibilityState === "visible") wake();
    },
    { signal: events.signal },
  );

  start();
  return {
    send(message) {
      if (status !== "open" || current?.socket.readyState !== WebSocket.OPEN) return false;
      current.socket.send(JSON.stringify(message));
      return true;
    },
    reconnect() {
      if (events.signal.aborted) return Promise.resolve(false);
      return new Promise<boolean>((resolve) => start(resolve));
    },
    close,
  };
}
