export default {
  referenceFiles: ["packages/design/tokens.css"],
  reportDescriptionlessDisables: true,
  reportNeedlessDisables: true,
  overrides: [
    { files: ["**/*.svelte"], customSyntax: "./lint/svelte-syntax.js" },
    {
      files: ["packages/design/tokens.css", "games/*/ui/theme.css"],
      rules: { "property-disallowed-list": null },
    },
  ],
  rules: {
    "no-unknown-custom-properties": true,
    // 値を独自の変数に移して検査をすり抜けるのを防ぐ。
    "property-disallowed-list": ["/^--/"],
    "value-type-custom-property-required-list": [
      ["color", "length", "time"],
      {
        ignoreValues: ["0", "transparent", "currentColor"],
        ignoreProperties: {
          length: [
            "/^(min-|max-)?(width|height|inline-size|block-size)$/",
            "/^grid-template/",
            "/^(border|outline)(-(top|right|bottom|left|width|offset))?$/",
            "/^(inset|top|right|bottom|left)$/",
            "transform",
          ],
        },
      },
    ],
    "declaration-property-custom-property-allowed-list": {
      "/^(margin|padding|gap|row-gap|column-gap)/": ["/^--space-/"],
      "/radius$/": ["/^--radius-/"],
      "font-size": ["/^--text-/"],
      "/color$/": ["/^--(color|stone)-/"],
    },
    "declaration-property-value-allowed-list": {
      "font-weight": ["/^var\\(--weight-/", "inherit"],
      "font-size": ["/^var\\(--text-[\\w-]+\\)$/", "inherit"],
      font: ["inherit"],
    },
    "declaration-property-value-disallowed-list": {
      "/.+/": ["/var\\(\\s*--[\\w-]+\\s*,/"],
    },
  },
};
