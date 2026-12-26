import { createHash } from "node:crypto";
import { env, exports } from "cloudflare:workers";
import { expect, it, vi } from "vitest";
import { create, host, profile, saveProfile } from "./room-test-client.ts";

function put(body: string, origin = host) {
  return exports.default.fetch(origin + "/api/account", {
    method: "PUT",
    headers: { Origin: origin },
    body,
  });
}

function get(cookie?: string) {
  return exports.default.fetch(host + "/api/account", {
    headers: cookie === undefined ? undefined : { Cookie: cookie },
  });
}

it.each([
  [host, "__Host-session", "; Secure"],
  ["http://localhost:8787", "session", ""],
])("初回の保存で整えたプロフィールと Cookie を返す (%s)", async (origin, name, secure) => {
  const response = await put(
    JSON.stringify({ name: "  e\u0301　 𠮷𠮷𠮷𠮷𠮷𠮷𠮷👩🏽‍💻  ", icon: "cat" }),
    origin,
  );
  expect(response.status).toBe(201);
  expect(await response.json()).toEqual({ name: "é 𠮷𠮷𠮷𠮷𠮷𠮷𠮷👩🏽‍💻", icon: "cat" });
  expect(response.headers.get("Set-Cookie")).toMatch(
    new RegExp(`^${name}=[\\w-]{43}; Path=/; Max-Age=34560000; HttpOnly; SameSite=Lax${secure}$`),
  );
});

it("同じ Cookie で保存したプロフィールを次の GET で返す", async () => {
  const cookie = await saveProfile();
  const changed = { name: "次郎", icon: "dog" };
  expect(await saveProfile(changed, cookie)).toBe(cookie);
  const response = await get(cookie);
  expect(response.status).toBe(200);
  expect(response.headers.get("Cache-Control")).toBe("no-store");
  expect(response.headers.get("Set-Cookie")).toMatch(/^__Host-session=.*Max-Age=34560000/);
  expect(await response.json()).toEqual(changed);
});

it("Cookie なし、知らない値、HTTPS での手元用 Cookie では使えない", async () => {
  const cookie = await saveProfile();
  for (const candidate of [
    undefined,
    "__Host-session=" + "A".repeat(43),
    cookie.replace("__Host-", ""),
  ]) {
    const response = await get(candidate);
    expect(response.status).toBe(200);
    expect(await response.json()).toBeNull();
    expect(response.headers.has("Set-Cookie")).toBe(false);
  }
});

it.each([
  [JSON.stringify({ ...profile, name: "a\u200Db" }), "invalid_name"],
  [JSON.stringify({ ...profile, icon: "!" }), "invalid_icon"],
  ["{", "invalid_body"],
  [JSON.stringify(profile).padEnd(4097), "invalid_body"],
])("入力を断る理由 %s を返し、Cookie を発行しない", async (body, reason) => {
  const response = await put(body);
  expect(response.status).toBe(400);
  expect(await response.json()).toEqual({ reason });
  expect(response.headers.has("Set-Cookie")).toBe(false);
});

it("最後に使ってから400日までは使え、401日で失効する", async () => {
  const start = Date.UTC(2027, 0, 1);
  const day = 86_400_000;
  const now = vi.spyOn(Date, "now").mockReturnValue(start);
  try {
    const cookie = await saveProfile();
    // 使った日時を書かない1日未満の再訪と、書く再訪のどちらからも400日使える。
    for (const elapsed of [0.75, 400.75, 800.75]) {
      now.mockReturnValue(start + elapsed * day);
      expect(await (await get(cookie)).json()).toEqual(profile);
    }
    now.mockReturnValue(start + 1201.75 * day);
    expect(await (await get(cookie)).json()).toBeNull();
    const response = await exports.default.fetch(host + "/api/account", {
      method: "PUT",
      headers: { Origin: host, Cookie: cookie },
      body: JSON.stringify(profile),
    });
    expect(response.status).toBe(201);
    expect(response.headers.get("Set-Cookie")).not.toContain(cookie);
  } finally {
    now.mockRestore();
  }
});

it("D1 に Cookie の値を保存せず、アカウントを消すと Cookie も使えなくなる", async () => {
  const cookie = await saveProfile();
  const token = cookie.slice("__Host-session=".length);
  const hash = createHash("sha256").update(token).digest("hex");
  const session = await env.DB.prepare("SELECT * FROM sessions WHERE token_hash = ?")
    .bind(hash)
    .first<{ account_id: string }>();
  expect(session).not.toBeNull();
  const account = await env.DB.prepare("SELECT * FROM accounts WHERE id = ?")
    .bind(session!.account_id)
    .first();
  expect(JSON.stringify([account, session])).not.toContain(token);

  await env.DB.prepare("DELETE FROM accounts WHERE id = ?").bind(session!.account_id).run();
  expect(await (await get(cookie)).json()).toBeNull();
  expect(
    await env.DB.prepare("SELECT * FROM sessions WHERE token_hash = ?").bind(hash).first(),
  ).toBeNull();
});

it.each([undefined, "https://other.example.test"])(
  "別の Origin または Origin なしを断る (%s)",
  async (origin) => {
    const { room, owner } = await create();
    const headers = new Headers({ Cookie: owner });
    if (origin !== undefined) headers.set("Origin", origin);
    const update = await exports.default.fetch(host + "/api/account", {
      method: "PUT",
      headers,
      body: JSON.stringify(profile),
    });
    const createRoom = await exports.default.fetch(host + "/api/rooms", {
      method: "POST",
      headers,
      body: "{}",
    });
    headers.set("Upgrade", "websocket");
    const connect = await exports.default.fetch(host + "/api/rooms/" + room, { headers });
    expect([update.status, createRoom.status, connect.status]).toEqual([403, 403, 403]);
  },
);

it("D1 が失敗したら GET、PUT、接続を失敗させる", async () => {
  const { room, owner } = await create();
  const headers = { Origin: host, Cookie: owner };
  await env.DB.prepare("ALTER TABLE sessions RENAME TO unavailable_sessions").run();
  try {
    await expect(get(owner)).rejects.toThrow("no such table: sessions");
    await expect(
      exports.default.fetch(host + "/api/account", {
        method: "PUT",
        headers,
        body: JSON.stringify(profile),
      }),
    ).rejects.toThrow("no such table: sessions");
    await expect(
      exports.default.fetch(host + "/api/rooms/" + room, {
        headers: { ...headers, Upgrade: "websocket" },
      }),
    ).rejects.toThrow("no such table: sessions");
  } finally {
    await env.DB.prepare("ALTER TABLE unavailable_sessions RENAME TO sessions").run();
  }
});
