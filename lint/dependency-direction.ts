import { globSync, readFileSync } from "node:fs";
import { dirname, relative, resolve, sep } from "node:path";
import { definePlugin, defineRule, type ESTree } from "@oxlint/plugins";

// dependency-cruiser は .svelte をコンパイルしてから調べるため、.svelte 内の import type を見落とす。
// Oxlint は script ブロックをそのまま読むので型だけの依存も検出できる。
// ただしマークアップに直接書いた import()（{#await import(...)} など）は対象外。script に書くこと。

// 前の層ほど上位。上位から下位への依存だけを許す。
// packages 以外は同じ層どうしの依存も禁じ、共通部分は packages に置く。
const layers = ["apps", "games", "packages"];

type Package = { layer: string; dir: string };

function packageAt(cwd: string, path: string): Package | undefined {
  const [layer, name] = relative(cwd, path).split(sep);
  return layer && name && layers.includes(layer) ? { layer, dir: `${layer}/${name}` } : undefined;
}

function readPackageNames(cwd: string): Map<string, Package> {
  const packages = new Map<string, Package>();
  for (const manifest of globSync(`{${layers.join(",")}}/*/package.json`, { cwd })) {
    const path = resolve(cwd, manifest);
    const { name } = JSON.parse(readFileSync(path, "utf8")) as { name: string };
    const found = packageAt(cwd, path);
    if (found) packages.set(name, found);
  }
  return packages;
}

function violation(from: Package, to: Package): string | undefined {
  if (from.dir === to.dir) return undefined;
  if (from.layer === to.layer && from.layer !== "packages") {
    return `${from.layer} 同士は import できません`;
  }
  if (layers.indexOf(to.layer) < layers.indexOf(from.layer)) {
    return `${from.layer} から ${to.layer} は import できません`;
  }
  return undefined;
}

const dependencyDirection = defineRule({
  create(context) {
    const from = packageAt(context.cwd, context.filename);
    if (!from) return {};
    const packageNames = readPackageNames(context.cwd);

    const check = (node: ESTree.Node) => {
      const source = "source" in node ? node.source : null;
      if (source?.type !== "Literal" || typeof source.value !== "string") return;
      const specifier = source.value;
      const to = specifier.startsWith(".")
        ? packageAt(context.cwd, resolve(dirname(context.filename), specifier))
        : packageNames.get(specifier.split("/", specifier.startsWith("@") ? 2 : 1).join("/"));
      const message = to && violation(from, to);
      if (message) context.report({ message: `${message}: ${specifier}`, node });
    };

    return {
      ImportDeclaration: check,
      ImportExpression: check,
      ExportNamedDeclaration: check,
      ExportAllDeclaration: check,
      TSImportType: check,
    };
  },
});

export default definePlugin({
  meta: { name: "tetraboard" },
  rules: { "dependency-direction": dependencyDirection },
});
