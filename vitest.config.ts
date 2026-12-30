import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";
export default defineConfig({
  resolve: { alias: { "@": fileURLToPath(new URL("./src", import.meta.url)) } },
  test: {
    exclude: [
      "e2e/**",
      "e2e-discovery/**",
      "e2e-timing/**",
      "e2e-navigation/**",
      "node_modules/**",
      "**/*.local.test.ts",
      "**/*.live.test.ts",
    ],
  },
});
