import { Declaration, Input, parse, Root } from "postcss";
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
    const inlineRoots = new Map(
      document.nodes
        .filter((root) => root.source.inline)
        .map((root) => [root.source.start.offset, root]),
    );

    visit(parseSvelte(css, { modern: true }).fragment, (node) => {
      const value = declares(node) ? staticText(node.value) : null;
      if (value === null) return;
      const position = (offset) => ({ ...lineAndColumn(input, offset), offset });
      const range = { input, start: position(node.start), end: position(node.end) };
      if (node.type === "Attribute" && node.name === "style") {
        const firstPart = Array.isArray(node.value) ? node.value[0] : node.value;
        const existing = inlineRoots.get(firstPart.start);
        if (existing && firstPart.raw === value) return;

        const root = parse(value, options);
        root.source = range;
        root.walk((child) => {
          child.source = range;
        });
        if (existing) {
          // 属性を二度検査しないよう、式を解決した宣言で置き換える。
          existing.removeAll().append(root);
        } else {
          document.nodes.push(root);
        }
        return;
      }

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
    (node.type === "Attribute" && (node.name === "style" || PRESENTATION_ATTRIBUTES.has(node.name)))
  );
}

// 地の文、リテラル、展開のないテンプレート文字列と文字列同士の連結を読む。
// 変数、条件式、関数呼び出しなどを含む値は評価しない。
function staticText(value) {
  if (value === true) return null;
  const parts = Array.isArray(value) ? value : [value];
  const texts = parts.map((part) =>
    part.type === "Text" ? part.data : staticExpression(part.expression),
  );
  return texts.includes(null) ? null : texts.join("");
}

function staticExpression(expression) {
  if (expression.type === "Literal") return String(expression.value);
  if (expression.type === "TemplateLiteral" && expression.expressions.length === 0) {
    return expression.quasis[0].value.cooked;
  }
  if (expression.type === "BinaryExpression" && expression.operator === "+") {
    const left = staticString(expression.left);
    const right = staticString(expression.right);
    if (left !== null && right !== null) return left + right;
  }
  return null;
}

function staticString(expression) {
  if (expression.type === "Literal" && typeof expression.value !== "string") return null;
  return staticExpression(expression);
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
