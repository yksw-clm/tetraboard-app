import { NAME_MAX, type Profile } from "./protocol.ts";

export function parseProfile(input: unknown): Profile | null {
  if (
    input === null ||
    typeof input !== "object" ||
    !("name" in input) ||
    typeof input.name !== "string" ||
    !("icon" in input) ||
    typeof input.icon !== "string" ||
    !/^[a-z0-9-]{1,32}$/.test(input.icon) ||
    /[\p{C}\p{Zl}\p{Zp}]/u.test(input.name)
  ) {
    return null;
  }

  const name = input.name.normalize("NFC").trim().replace(/\s+/gu, " ");
  return [...name].length <= NAME_MAX && /[\p{L}\p{N}\p{P}\p{S}]/u.test(name)
    ? { name, icon: input.icon }
    : null;
}
