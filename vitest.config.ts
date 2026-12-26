import { configDefaults, defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    projects: [
      { test: { name: "node", exclude: [...configDefaults.exclude, "apps/realtime/**"] } },
      "./apps/realtime/vitest.config.ts",
      { test: { name: "realtime-network", include: ["apps/realtime/src/index.test.ts"] } },
    ],
  },
});
