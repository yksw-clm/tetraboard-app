import type { ClientMessage, ServerMessage } from "@tetraboard/protocol";

export type ConnectionStatus =
  | "connecting"
  | "open"
  | "reconnecting"
  | "left"
  | "gone"
  | "outdated";

/** 手動で開いた1本に操作を結び付け、別の接続に着席を持ち越さない。 */
export interface OpenedConnection {
  /** 最初の全体を receive に渡し終えたら true。それより前に接続を失えば false。 */
  readonly ready: Promise<boolean>;
  send(message: Exclude<ClientMessage, { type: "enter" }>): boolean;
}

export interface RoomConnection {
  /** 接続できていない間の操作を持ち越すと、古い席や設定に対して送ることになる。 */
  send(message: Exclude<ClientMessage, { type: "enter" }>): boolean;
  reconnect(): Promise<OpenedConnection | null>;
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
  let current:
    | { socket: WebSocket; send: RoomConnection["send"]; ping(): void; dispose(): void }
    | undefined;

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
    publish("reconnecting");
  }

  function start(opened?: (connection: OpenedConnection | null) => void) {
    clearTimeout(retryTimer);
    current?.dispose();

    const socket = new WebSocket(url);
    const listeners = new AbortController();
    const listenerOptions = { signal: listeners.signal };
    const ready = opened && Promise.withResolvers<boolean>();
    let waitingForSnapshot = true;
    const snapshotTimer = setTimeout(retry, 10_000);
    let heartbeat: ReturnType<typeof setInterval> | undefined;
    let responseTimer: ReturnType<typeof setTimeout> | undefined;

    function ping() {
      socket.send("ping");
      // 前面復帰が重なっても、すでに待っている応答の期限は延ばさない。
      responseTimer ??= setTimeout(retry, 5_000);
    }

    const send: RoomConnection["send"] = (message) => {
      if (status !== "open" || current?.socket !== socket || socket.readyState !== WebSocket.OPEN) {
        return false;
      }
      socket.send(JSON.stringify(message));
      return true;
    };

    current = {
      socket,
      send,
      ping,
      dispose() {
        listeners.abort();
        clearTimeout(snapshotTimer);
        clearInterval(heartbeat);
        clearTimeout(responseTimer);
        opened?.(null);
        ready?.resolve(false);
        socket.close();
      },
    };

    socket.addEventListener(
      "open",
      () => {
        socket.send(JSON.stringify({ type: "enter" } satisfies ClientMessage));
        if (ready) opened?.({ ready: ready.promise, send });
        opened = undefined;
        heartbeat = setInterval(ping, 20_000);
      },
      listenerOptions,
    );

    socket.addEventListener(
      "message",
      ({ data }) => {
        if (data === "pong") {
          clearTimeout(responseTimer);
          responseTimer = undefined;
          return;
        }
        if (typeof data !== "string") return;
        let message: ServerMessage | null;
        try {
          message = JSON.parse(data) as ServerMessage | null;
        } catch {
          return;
        }
        const firstSnapshot = message?.type === "snapshot" && waitingForSnapshot;
        if (firstSnapshot) {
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
          if (firstSnapshot) ready?.resolve(true);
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
      return current?.send(message) ?? false;
    },
    reconnect() {
      if (events.signal.aborted) return Promise.resolve(null);
      return new Promise<OpenedConnection | null>((resolve) => start(resolve));
    },
    close,
  };
}
