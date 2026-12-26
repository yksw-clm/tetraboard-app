import { expect } from "vitest";
import type { ClientMessage, ServerMessage, Snapshot } from "@tetraboard/protocol";

type Packet = MessageEvent | CloseEvent;

export function listen(socket: WebSocket) {
  const queue: Packet[] = [];
  let shown: Snapshot | undefined;
  let waiting = Promise.withResolvers<void>();
  const receive = (packet: Packet) => {
    queue.push(packet);
    waiting.resolve();
  };
  socket.addEventListener("message", receive);
  socket.addEventListener("close", receive);

  async function next() {
    if (queue.length === 0) await waiting.promise;
    const packet = queue.shift()!;
    if (queue.length === 0) waiting = Promise.withResolvers<void>();
    return packet;
  }

  const send = (request: ClientMessage) => socket.send(JSON.stringify(request));

  async function message(): Promise<ServerMessage> {
    const packet = await next();
    expect(packet.type).toBe("message");
    const result = JSON.parse((packet as MessageEvent).data as string) as ServerMessage;
    if (result.type === "snapshot") shown = result;
    return result;
  }

  /** 最後に読んだ全体を画面とみなし、そこに出ている席と設定で準備完了を送る。 */
  function ready() {
    if (shown === undefined || shown.you === "spectator") throw new Error("Not seated");
    const { settingsVersion, players, you } = shown;
    send({ type: "ready", settingsVersion, memberId: players[you].memberId });
  }

  /** 最後に読んだ全体を、参加を押したときの画面とみなす。 */
  function sit() {
    if (shown === undefined) throw new Error("Not entered");
    send({ type: "sit", removals: shown.removals });
  }

  return {
    socket,
    send,
    ready,
    sit,
    message,
    async snapshot(): Promise<Snapshot> {
      const result = await message();
      expect(result.type).toBe("snapshot");
      return result as Snapshot;
    },
    async closed(code: number) {
      const packet = await next();
      expect(packet.type).toBe("close");
      expect((packet as CloseEvent).code).toBe(code);
    },
    next,
  };
}
