import { fileURLToPath } from "node:url";
import stylelint from "stylelint";
import { expect, test } from "vitest";

const codeFilename = fileURLToPath(new URL("../apps/web/src/example.svelte", import.meta.url));

test.each([
  [
    "色の直書き",
    "<style>p { color: #123456; }</style>",
    "value-type-custom-property-required-list",
  ],
  [
    "文字サイズの直書き",
    "<style>p { font-size: 18px; }</style>",
    "value-type-custom-property-required-list",
  ],
  [
    "文字サイズのキーワード",
    "<style>p { font-size: large; }</style>",
    "declaration-property-value-allowed-list",
  ],
  [
    "文字サイズの割合",
    "<style>p { font-size: 110%; }</style>",
    "declaration-property-value-allowed-list",
  ],
  [
    "色のフォールバック",
    "<style>p { color: var(--color-text, #123456); }</style>",
    "declaration-property-value-disallowed-list",
  ],
  [
    "余白の直書き",
    "<style>p { margin: 13px; }</style>",
    "value-type-custom-property-required-list",
  ],
  [
    "時間の直書き",
    "<style>p { transition-duration: 150ms; }</style>",
    "value-type-custom-property-required-list",
  ],
  [
    "太さの直書き",
    "<style>p { font-weight: 600; }</style>",
    "declaration-property-value-allowed-list",
  ],
  [
    "未定義の名前",
    "<style>p { color: var(--color-missing); }</style>",
    "no-unknown-custom-properties",
  ],
  [
    "用途違い",
    "<style>p { padding: var(--text-m); }</style>",
    "declaration-property-custom-property-allowed-list",
  ],
  ["独自の変数", "<style>p { --local: red; }</style>", "property-disallowed-list"],
  ["インラインの色", '<p style="color: red">例</p>', "value-type-custom-property-required-list"],
  ["style: の色", '<p style:color="red">例</p>', "value-type-custom-property-required-list"],
  [
    "style: の文字サイズ",
    '<p style:font-size="18px">例</p>',
    "declaration-property-value-allowed-list",
  ],
  ["SVG の色", '<svg fill="#123456"></svg>', "value-type-custom-property-required-list"],
  [
    "SVG の文字サイズ",
    '<svg><text font-size="18">例</text></svg>',
    "declaration-property-value-allowed-list",
  ],
])("%sを検出する", async (_example, code, rule) => {
  const result = await stylelint.lint({ code, codeFilename });

  expect(result.errored).toBe(true);
  expect(
    result.results.flatMap(({ warnings }) => warnings.map((warning) => warning.rule)),
  ).toContain(rule);
});

test("役割に合うトークンと部品固有の寸法を使うと通る", async () => {
  const result = await stylelint.lint({
    codeFilename,
    code: `
      <p style="color: var(--color-text)" style:font-size="var(--text-m)">例</p>
      <p style:--size={size} style:width="{width}px">例</p>
      <svg fill="none" stroke="currentColor" stroke-width="2"></svg>
      <Icon fill="#123456" />
      <style>
        p {
          width: 218px;
          padding: var(--space-2);
          font-size: var(--text-m);
          font-weight: var(--weight-strong);
          background: var(--color-surface);
          border: 1px solid var(--color-line);
          border-radius: var(--radius-panel);
          box-shadow: var(--shadow-panel);
          transition-duration: var(--duration-fast);
        }
        svg {
          margin: 0;
          background: transparent;
          fill: currentColor;
          font: inherit;
        }
      </style>
    `,
  });

  expect(result.errored).toBe(false);
  expect(result.results.flatMap(({ warnings }) => warnings)).toEqual([]);
});
