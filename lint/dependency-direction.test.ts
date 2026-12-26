import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { afterEach, beforeEach, expect, test } from "vitest";

const repository = resolve(import.meta.dirname, "..");
let workspace: string;

function write(path: string, content: string) {
  const target = join(workspace, path);
  mkdirSync(dirname(target), { recursive: true });
  writeFileSync(target, content);
}

// ルールの有効化漏れも見つかるよう、リポジトリの設定をそのまま使って Oxlint を起動する。
function lint() {
  const result = spawnSync(
    join(repository, "node_modules/.bin/oxlint"),
    ["-c", join(repository, ".oxlintrc.json"), "--format", "unix"],
    { cwd: workspace, encoding: "utf8" },
  );
  return { status: result.status, output: result.stdout + result.stderr };
}

beforeEach(() => {
  workspace = mkdtempSync(join(tmpdir(), "dependency-direction-"));
  for (const dir of ["apps/web", "apps/realtime", "games/shogi", "games/go", "packages/ui"]) {
    write(`${dir}/package.json`, JSON.stringify({ name: `@example/${dir.split("/")[1]}` }));
  }
});

afterEach(() => rmSync(workspace, { recursive: true }));

test.each([
  ["apps → apps", "apps/web/src/a.ts", 'export { a } from "@example/realtime";'],
  ["サブパス", "apps/web/src/a.ts", 'export { a } from "@example/realtime/room";'],
  ["相対パス", "apps/web/src/a.ts", 'export * from "../../realtime/src/b";'],
  ["動的 import", "apps/web/src/a.ts", 'export const load = () => import("@example/realtime");'],
  ["import 型", "apps/web/src/a.ts", 'export type A = import("@example/realtime").A;'],
  [
    ".svelte の型だけの import",
    "apps/web/src/A.svelte",
    '<script lang="ts">import type { A } from "@example/realtime"; let a: A = 1;</script>{a}',
  ],
  ["games → 別の games", "games/shogi/a.ts", 'export { a } from "@example/go";'],
  ["games → 別の games の相対パス", "games/shogi/a.ts", 'export { a } from "../go/a";'],
  ["games → apps", "games/shogi/a.ts", 'export { a } from "@example/web";'],
  ["packages → apps", "packages/ui/a.ts", 'export { a } from "@example/web";'],
  ["packages → games", "packages/ui/a.ts", 'export { a } from "@example/shogi";'],
])("禁止した依存を検出する: %s", (_, path, content) => {
  write(path, content);
  const { status, output } = lint();
  expect(output).toContain("tetraboard(dependency-direction)");
  expect(status).toBe(1);
});

test("許可した依存と外部パッケージは通す", () => {
  write("apps/web/src/a.ts", 'export { a } from "@example/shogi";\nexport { b } from "./b";');
  write("apps/web/src/b.ts", 'export { b } from "@example/ui";\nexport { c } from "svelte";');
  write("games/shogi/ui/a.ts", 'export { a } from "@example/ui";\nexport { b } from "../rules/b";');
  write("games/shogi/rules/b.ts", 'export { b } from "@example/shogi/c";');
  expect(lint()).toMatchObject({ status: 0 });
});
