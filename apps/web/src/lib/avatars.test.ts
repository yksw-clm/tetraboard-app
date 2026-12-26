import { statSync } from "node:fs";
import { validateProfile } from "@tetraboard/protocol";
import { expect, test } from "vitest";
import { avatars, avatarSource } from "./avatars.ts";

test("一覧のアイコンはプロフィールに保存でき、対応する絵がある", () => {
  for (const { id } of avatars) {
    const profile = { name: "ゲスト", icon: id };
    expect(validateProfile(profile)).toEqual(profile);
    expect(statSync(new URL(`../../static${avatarSource(id)}`, import.meta.url)).isFile()).toBe(
      true,
    );
  }
});
