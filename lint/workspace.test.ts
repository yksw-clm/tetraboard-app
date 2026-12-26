import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, test } from "vitest";

// pnpm -r run は、そのスクリプトがないパッケージを何も言わずに飛ばす。
test("すべてのパッケージが型検査の対象になっている", () => {
  const root = join(import.meta.dirname, "..");
  const { stdout } = spawnSync("pnpm", ["ls", "-r", "--depth", "-1", "--json"], {
    cwd: root,
    encoding: "utf8",
  });
  const packages = (JSON.parse(stdout) as { path: string }[]).filter(({ path }) => path !== root);
  const missing = packages.filter(({ path }) => {
    const manifest = JSON.parse(readFileSync(join(path, "package.json"), "utf8"));
    return !manifest.scripts?.typecheck;
  });
  expect(packages).not.toHaveLength(0);
  expect(missing).toEqual([]);
});
