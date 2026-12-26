import { sessionMaxAge } from "./account.ts";

function secure(request: Request): boolean {
  return new URL(request.url).protocol === "https:";
}

export function readSessionToken(request: Request): string | null {
  const name = secure(request) ? "__Host-session" : "session";
  const prefix = name + "=";
  const cookie = request.headers
    .get("Cookie")
    ?.split(";")
    .map((part) => part.trim())
    .find((part) => part.startsWith(prefix));
  const token = cookie?.slice(prefix.length);
  return token !== undefined && /^[A-Za-z0-9_-]{42}[AEIMQUYcgkosw048]$/.test(token) ? token : null;
}

export function sessionCookie(request: Request, token: string): string {
  const https = secure(request);
  const name = https ? "__Host-session" : "session";
  return `${name}=${token}; Path=/; Max-Age=${sessionMaxAge}; HttpOnly; SameSite=Lax${https ? "; Secure" : ""}`;
}
