import { expect } from "vitest";
import type { ClientMessage, ServerMessage, Snapshot } from "@tetraboard/protocol";

type Packet = MessageEvent | CloseEvent;

export function listen(socket: WebSocket) {
  const queue: Packet[] = [];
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
    return JSON.parse((packet as MessageEvent).data as string) as ServerMessage;
  }

  return {
    socket,
    send,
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
