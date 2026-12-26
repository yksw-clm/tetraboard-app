import { randomBytes, createHash } from "node:crypto";
import type { Profile } from "@tetraboard/protocol";

export interface Account {
  readonly id: string;
  readonly profile: Profile;
}

export const sessionMaxAge = 400 * 24 * 60 * 60;
const day = 24 * 60 * 60 * 1000;
// 最後に使った日時の記録は最大1日遅れるので、サーバーの期限には1日を足す。
const sessionLifetime = sessionMaxAge * 1000 + day;

function hashToken(token: string): string {
  return createHash("sha256").update(token).digest("hex");
}

export async function findAccount(
  db: D1Database,
  token: string,
  now: number,
): Promise<Account | null> {
  const hash = hashToken(token);
  const row = await db
    .prepare(
      `SELECT id, name, icon, used_at FROM sessions
     JOIN accounts ON accounts.id = sessions.account_id
     WHERE token_hash = ? AND used_at > ?`,
    )
    .bind(hash, now - sessionLifetime)
    .first<Profile & { id: string; used_at: number }>();
  if (row === null) return null;
  if (row.used_at <= now - day) {
    await db
      .prepare("UPDATE sessions SET used_at = ? WHERE token_hash = ? AND used_at <= ?")
      .bind(now, hash, now - day)
      .run();
  }
  return { id: row.id, profile: { name: row.name, icon: row.icon } };
}

export async function createGuest(db: D1Database, profile: Profile, now: number): Promise<string> {
  const id = crypto.randomUUID();
  const token = randomBytes(32).toString("base64url");
  await db.batch([
    db
      .prepare("INSERT INTO accounts (id, name, icon) VALUES (?, ?, ?)")
      .bind(id, profile.name, profile.icon),
    db
      .prepare("INSERT INTO sessions (token_hash, account_id, used_at) VALUES (?, ?, ?)")
      .bind(hashToken(token), id, now),
  ]);
  return token;
}

export async function setProfile(db: D1Database, id: string, profile: Profile): Promise<void> {
  const result = await db
    .prepare("UPDATE accounts SET name = ?, icon = ? WHERE id = ?")
    .bind(profile.name, profile.icon, id)
    .run();
  if (result.meta.changes !== 1) throw new Error("Account disappeared during profile update");
}
