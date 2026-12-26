import { Declaration, Input, Root } from "postcss";
import postcssHtml from "postcss-html";
import { parse as parseSvelte } from "svelte/compiler";

// postcss-html は style 属性と <style> しか読まない。
// SVG では属性でも色と文字を指定できるので、CSS の宣言と同じ検査に通す。
const PRESENTATION_ATTRIBUTES = new Set([
  "color",
  "fill",
  "stroke",
  "stop-color",
  "flood-color",
  "lighting-color",
  "font-size",
  "font-weight",
]);

const html = postcssHtml();

export default {
  stringify: html.stringify,
  parse(source, options) {
    const document = html.parse(source, options);
    const css = String(source);
    const input = new Input(css, options);

    visit(parseSvelte(css, { modern: true }).fragment, (node) => {
      const value = declares(node) ? staticText(node.value) : null;
      if (value === null) return;
      const position = (offset) => ({ ...lineAndColumn(input, offset), offset });
      const range = { input, start: position(node.start), end: position(node.end) };
      const root = new Root({ source: range });
      root.append(new Declaration({ prop: node.name, value, source: range }));
      document.nodes.push(root);
    });
    return document;
  },
};

function declares(node) {
  return (
    node.type === "StyleDirective" ||
    (node.type === "Attribute" && PRESENTATION_ATTRIBUTES.has(node.name))
  );
}

// 実行時に決まる値は検査できないので null を返す。
function staticText(value) {
  if (value === true) return null;
  const parts = Array.isArray(value) ? value : [value];
  const texts = parts.map((part) =>
    part.type === "Text"
      ? part.data
      : part.expression.type === "Literal"
        ? String(part.expression.value)
        : null,
  );
  return texts.includes(null) ? null : texts.join("");
}

function lineAndColumn(input, offset) {
  const { line, col } = input.fromOffset(offset);
  return { line, column: col };
}

function visit(node, callback) {
  if (Array.isArray(node)) {
    for (const child of node) visit(child, callback);
    return;
  }
  if (node === null || typeof node !== "object") return;
  if (node.type === "Component") {
    visit(node.fragment, callback);
    return;
  }
  callback(node);
  for (const child of Object.values(node)) visit(child, callback);
}
