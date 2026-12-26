import { URL, fileURLToPath } from "node:url";
import { cloudflareTest, readD1Migrations } from "@cloudflare/vitest-plugin";
import { configDefaults, defineProject } from "vitest/config";

export default defineProject({
  plugins: [cloudflareTest({ config: true })],
  test: {
    provide: {
      migrations: await readD1Migrations(fileURLToPath(new URL("./migrations", import.meta.url))),
    },
    name: "realtime",
    exclude: [...configDefaults.exclude, "**/index.test.ts"],
  },
});
