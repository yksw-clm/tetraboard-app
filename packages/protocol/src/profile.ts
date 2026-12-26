export interface Profile {
  readonly name: string;
  readonly icon: string;
}

export const NAME_MAX = 10;

const forbidden = /[\p{C}\p{Zl}\p{Zp}]/u;
// 連結の回数に上限を設け、1文字として数える列が長くなりすぎないようにする。
const emoji =
  /\p{RI}\p{RI}|\p{ExtPict}(?:\uFE0F|\p{EMod})?(?:\u200D\p{ExtPict}(?:\uFE0F|\p{EMod})?){0,3}/gu;

export function parseProfile(input: unknown): Profile | null {
  if (
    input === null ||
    typeof input !== "object" ||
    !("name" in input) ||
    typeof input.name !== "string" ||
    !("icon" in input) ||
    typeof input.icon !== "string" ||
    !/^[a-z0-9-]{1,32}$/.test(input.icon)
  ) {
    return null;
  }

  // ExtPict には未割り当ての文字も含まれるため、絵文字の中でも禁止文字の例外は連結子だけにする。
  const counted = input.name.replace(emoji, (sequence) =>
    forbidden.test(sequence.replaceAll("\u200D", "")) ? sequence : "🐈",
  );
  if (forbidden.test(counted)) return null;

  const name = input.name.normalize("NFC").trim().replace(/\s+/gu, " ");
  const normalizedCounted = counted.normalize("NFC").trim().replace(/\s+/gu, " ");
  return [...normalizedCounted].length <= NAME_MAX &&
    /[\p{L}\p{N}\p{P}\p{S}]/u.test(normalizedCounted)
    ? { name, icon: input.icon }
    : null;
}
