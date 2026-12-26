import { createServer } from "vite";

const server = await createServer({ server: { host: "127.0.0.1", port: 0 } });
await server.listen();

const address = server.httpServer?.address();
if (!address || typeof address !== "object") {
  throw new Error("開発サーバーのポートを取得できません。");
}

if (!process.send) throw new Error("テストからの IPC 接続がありません。");
process.send(address.port);
