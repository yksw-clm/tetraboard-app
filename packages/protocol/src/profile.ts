export interface Profile {
  readonly name: string;
  readonly icon: string;
}

export const NAME_MAX = 10;

const forbidden = /[\p{C}\p{Zl}\p{Zp}]/u;
const sequences =
  /\p{RI}\p{RI}|[0-9#*]\uFE0F\u20E3|\u{1F3F4}[\u{E0061}-\u{E007A}]+\u{E007F}|\p{ExtPict}(?:\uFE0F|\p{EMod})?(?:\u200D\p{ExtPict}(?:\uFE0F|\p{EMod})?){0,3}/gu;

function rgiEmoji(): RegExp | null {
  // Safari 16.4 などでは v フラグのリテラルを含むだけで画面のコードを読み込めなくなる。
  try {
    return new RegExp("^\\p{RGI_Emoji}$", "v");
  } catch {
    return null;
  }
}

const oneEmoji = rgiEmoji();

function countable(sequence: string): string {
  if (oneEmoji?.test(sequence)) return "🐈";
  const parts = sequence.replaceAll("\u200D", "");
  return oneEmoji === null && !forbidden.test(parts) ? "🐈" : parts;
}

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

  const counted = input.name.replace(sequences, countable);
  if (forbidden.test(counted)) return null;

  const name = input.name.normalize("NFC").trim().replace(/\s+/gu, " ");
  const normalizedCounted = counted.normalize("NFC").trim().replace(/\s+/gu, " ");
  return [...normalizedCounted].length <= NAME_MAX &&
    /[\p{L}\p{N}\p{P}\p{S}]/u.test(normalizedCounted)
    ? { name, icon: input.icon }
    : null;
}
