import { expect, it } from "vitest";
import { parseProfile } from "./profile.ts";

it.each([
  "👨‍👩‍👧‍👦",
  "🙋‍♀️",
  "👩🏽‍💻",
  "❤️",
  "🇯🇵",
  "1️⃣",
  "🏴\u{E0067}\u{E0062}\u{E0065}\u{E006E}\u{E0067}\u{E007F}",
])("%s を一文字と数え、元の絵文字を返す", (emoji) => {
  const profile = { name: "𠮷".repeat(9) + emoji, icon: "unknown-icon" };
  expect(parseProfile(profile)).toEqual(profile);
});

it("名前を NFC にそろえ、空白を整えてから文字を数える", () => {
  const input = { name: "  e\u0301　 𠮷𠮷𠮷𠮷𠮷𠮷𠮷𠮷  ", icon: "cat" };
  expect(parseProfile(input)).toEqual({ name: "é 𠮷𠮷𠮷𠮷𠮷𠮷𠮷𠮷", icon: "cat" });
});

it.each([
  "𠮷".repeat(11),
  "👩‍💻".repeat(11),
  "😀‍😀‍😀‍😀".repeat(3),
  "",
  "  ",
  "a\nb",
  "a\u202Eb",
  "a\u2028b",
  "a\u2029b",
  "a\u200Db",
  "👩‍💻\u200D",
  "👩‍💻‍👩‍💻‍👩",
  "\u{1FFFD}",
  "\u0301",
])("使えない名前を断る %j", (name) => {
  expect(parseProfile({ name, icon: "cat" })).toBeNull();
});

it.each(["", "🐈", "Cat", "a".repeat(33)])("使えないアイコンを断る %j", (icon) => {
  expect(parseProfile({ name: "太郎", icon })).toBeNull();
});
