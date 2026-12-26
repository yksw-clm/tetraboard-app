import { Buffer } from "node:buffer";
import { parseSettings } from "./match.ts";
import { games } from "./games.ts";
import { validateProfile } from "@tetraboard/protocol";
import { createGuest, findAccount, setProfile } from "./account.ts";
import { readSessionToken, sessionCookie } from "./session-cookie.ts";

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
    typeof input.seatCount !== "number"
  ) {
    return null;
  }

  const settings = parseSettings({ game: input.game, seatCount: input.seatCount }, input.settings);
  return settings === null ? null : { game: input.game, settings, seatCount: input.seatCount };
}

async function readJson(request: Request): Promise<unknown> {
  let body = "";
  if (request.body !== null) {
    for await (const chunk of request.body.pipeThrough(new TextDecoderStream())) {
      body += chunk;
      if (body.length > 4096) throw new Error("Request body is too large");
    }
  }
  return JSON.parse(body) as unknown;
}

export default {
  async fetch(request, env, ctx) {
    const { pathname, origin } = new URL(request.url);
    const upgrade = request.headers.get("Upgrade")?.toLowerCase() === "websocket";
    if (
      pathname.startsWith("/api/") &&
      (request.method !== "GET" || upgrade) &&
      request.headers.get("Origin") !== origin
    ) {
      return new Response(null, { status: 403 });
    }

    const token = readSessionToken(request);
    const now = Date.now();

    if (pathname === "/api/account") {
      const headers = new Headers({ "Cache-Control": "no-store" });
      if (request.method === "GET") {
        const account = token === null ? null : await findAccount(env.DB, token, now);
        if (account !== null && token !== null)
          headers.set("Set-Cookie", sessionCookie(request, token));
        return Response.json(account?.profile ?? null, { headers });
      }
      if (request.method === "PUT") {
        let input: unknown;
        try {
          input = await readJson(request);
        } catch {
          return Response.json({ reason: "invalid_body" }, { status: 400, headers });
        }
        const profile = validateProfile(input);
        if (typeof profile === "string") {
          return Response.json({ reason: profile }, { status: 400, headers });
        }
        if (token !== null) {
          const account = await findAccount(env.DB, token, now);
          if (account !== null) {
            await setProfile(env.DB, account.id, profile);
            headers.set("Set-Cookie", sessionCookie(request, token));
            return Response.json(profile, { headers });
          }
        }
        headers.set("Set-Cookie", sessionCookie(request, await createGuest(env.DB, profile, now)));
        return Response.json(profile, { status: 201, headers });
      }
    }

    if (request.method === "POST" && pathname === "/api/rooms") {
      const account = token === null ? null : await findAccount(env.DB, token, now);
      if (account === null) return new Response(null, { status: 401 });
      const info = parseCreate(await readJson(request).catch(() => null));
      if (info === null) return new Response(null, { status: 400 });

      const room = Buffer.from(crypto.getRandomValues(new Uint8Array(12))).toString("base64url");
      await ctx.exports.Room.getByName(room).create({ ...info, players: [account] });
      return Response.json({ room }, { status: 201 });
    }

    const route = /^\/api\/rooms\/([A-Za-z0-9_-]{16})$/.exec(pathname);
    if (request.method === "GET" && route !== null) {
      if (!upgrade) return new Response(null, { status: 426 });
      const account = token === null ? null : await findAccount(env.DB, token, now);
      const headers = new Headers({ Upgrade: "websocket" });
      if (account !== null) {
        // Workers Logs は名前に auth を含むヘッダーの値を伏せる。
        headers.set("tetraboard-auth", encodeURIComponent(JSON.stringify(account)));
      }
      return ctx.exports.Room.getByName(route[1]).fetch(new Request(request.url, { headers }));
    }
    return new Response(null, { status: 404 });
  },
} satisfies ExportedHandler<Env>;
