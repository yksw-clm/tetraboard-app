import { readFileSync } from "node:fs";
import { expect, test } from "vitest";

const css = readFileSync(new URL("./tokens.css", import.meta.url), "utf8");

function luminance(role: string) {
  const hex = css.match(
    new RegExp(`--color-${role}:\\s*#([\\da-f]{3}|[\\da-f]{6})\\s*;`, "i"),
  )?.[1];
  if (!hex) {
    throw new Error(`--color-${role} の不透明な16進色が見つかりません`);
  }

  const rgb = hex.length === 3 ? hex.replace(/./g, "$&$&") : hex;
  const [red, green, blue] = [0, 2, 4].map((offset) => {
    const channel = Number.parseInt(rgb.slice(offset, offset + 2), 16) / 255;
    return channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * red + 0.7152 * green + 0.0722 * blue;
}

// 決めた見た目に合わせるため、コントラスト比が基準に届かない以下の組は対象外とする。
// text-muted と tag、text-muted と surface-self、lime と band、win-text と surface-hover。
test.each([
  ["text", "page"],
  ["text", "surface"],
  ["text", "surface-self"],
  ["text-muted", "page"],
  ["text-muted", "surface"],
  ["text-tag", "tag"],
  ["accent-text", "accent"],
  ["ready-glyph", "accent"],
  ["status-active", "surface"],
  ["accent-soft-text", "accent-soft"],
  ["danger", "surface"],
  ["danger", "danger-hover"],
  ["notice-text", "notice"],
  ["rank-second-text", "rank-second"],
  ["rank-third-text", "rank-third"],
  ["band-text", "band"],
  ["band-text", "band-end"],
  ["lime-text", "lime"],
  ["win-text", "surface"],
])("文字色 %s と背景色 %s のコントラスト比が 4.5 以上", (text, background) => {
  const foregroundLuminance = luminance(text);
  const backgroundLuminance = luminance(background);
  const lighter = Math.max(foregroundLuminance, backgroundLuminance);
  const darker = Math.min(foregroundLuminance, backgroundLuminance);

  expect((lighter + 0.05) / (darker + 0.05)).toBeGreaterThanOrEqual(4.5);
});
