import { cloudflareTest } from "@cloudflare/vitest-plugin";
import { configDefaults, defineProject } from "vitest/config";

export default defineProject({
  plugins: [cloudflareTest({ config: true })],
  test: { name: "realtime", exclude: [...configDefaults.exclude, "**/index.test.ts"] },
});
