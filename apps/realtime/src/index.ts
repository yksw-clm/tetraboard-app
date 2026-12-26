import { Buffer } from "node:buffer";
import { games } from "./games.ts";
import { keyId } from "./key.ts";
import { parseProfile } from "@tetraboard/protocol";

export { Room } from "./room.ts";

function parseCreate(input: unknown) {
  if (
    input === null ||
    typeof input !== "object" ||
    !("game" in input) ||
    typeof input.game !== "string" ||
    !Object.hasOwn(games, input.game) ||
    !("settings" in input) ||
    !("seatCount" in input) ||
    typeof input.seatCount !== "number" ||
    !("key" in input) ||
    !("profile" in input)
  ) {
    return null;
  }

  const game = games[input.game];
  const settings = game.parseSettings(input.settings);
  const id = keyId(input.key);
  const profile = parseProfile(input.profile);
  if (
    settings === null ||
    id === null ||
    profile === null ||
    !game.seatCounts(settings).includes(input.seatCount)
  ) {
    return null;
  }
  return { game: input.game, settings, seatCount: input.seatCount, players: [{ id, profile }] };
}

export default {
  async fetch(request, _env, ctx) {
    const { pathname } = new URL(request.url);
    if (request.method === "POST" && pathname === "/rooms") {
      const input: unknown = await request.json().catch(() => null);
      const info = parseCreate(input);
      if (info === null) return new Response(null, { status: 400 });

      const room = Buffer.from(crypto.getRandomValues(new Uint8Array(12))).toString("base64url");
      await ctx.exports.Room.getByName(room).create(info);
      return Response.json({ room }, { status: 201 });
    }

    const route = /^\/rooms\/([A-Za-z0-9_-]{16})$/.exec(pathname);
    if (request.method === "GET" && route !== null) {
      if (request.headers.get("Upgrade")?.toLowerCase() !== "websocket") {
        return new Response(null, { status: 426 });
      }
      return ctx.exports.Room.getByName(route[1]).fetch(request);
    }
    return new Response(null, { status: 404 });
  },
} satisfies ExportedHandler;
