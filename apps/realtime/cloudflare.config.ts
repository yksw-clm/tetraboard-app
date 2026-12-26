import { defineConfig, exports } from "cf/config";
import * as entrypoint from "./src/index.ts" with { type: "cf-worker" };

export default defineConfig({
  worker: {
    name: "tetraboard-realtime",
    entrypoint,
    compatibilityDate: "2026-12-17",
    compatibilityFlags: ["nodejs_compat", "web_socket_manual_reply_to_close"],
    exports: { Room: exports.durableObject({ storage: "sqlite" }) },
  },
});
