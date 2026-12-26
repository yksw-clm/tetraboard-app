import { bindings, defineConfig, exports } from "cf/config";
import * as entrypoint from "./src/index.ts" with { type: "cf-worker" };

export default defineConfig({
  worker: {
    name: "tetraboard-realtime",
    entrypoint,
    compatibilityDate: "2026-12-17",
    compatibilityFlags: ["nodejs_compat"],
    env: { DB: bindings.d1({ id: "e066e88b-23d2-401d-b884-bf98221bca85" }) },
    exports: { Room: exports.durableObject({ storage: "sqlite" }) },
  },
});
