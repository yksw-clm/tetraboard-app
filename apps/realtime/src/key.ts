import { createHash } from "node:crypto";

export function keyId(key: unknown): string | null {
  // 32バイトの正規の base64url 表現では、末尾の未使用ビットが 0 になる。
  if (typeof key !== "string" || !/^[A-Za-z0-9_-]{42}[AEIMQUYcgkosw048]$/.test(key)) {
    return null;
  }
  return createHash("sha256").update(key).digest("hex");
}
