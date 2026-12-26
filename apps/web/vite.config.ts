import adapter from "@sveltejs/adapter-cloudflare";
import { sveltekit } from "@sveltejs/kit/vite";
import { defineConfig } from "vite";

export default defineConfig({
  server: { proxy: { "/api": { target: "http://localhost:8787", ws: true } } },
  plugins: [
    sveltekit({
      adapter: adapter(),
      // 旧記法（export let や $: など）が混ざるとコンパイルエラーにする。
      compilerOptions: {
        runes: ({ filename }) => (filename.includes("node_modules") ? undefined : true),
      },
    }),
  ],
});
