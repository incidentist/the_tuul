// vitest.config.ts
import { defineConfig } from "vitest/config";
import vue2 from "@vitejs/plugin-vue";
import path from "path";
import { pluginSourcePlugin } from "./vite.config.common";

export default defineConfig({
  plugins: [vue2(), pluginSourcePlugin()],
  resolve: {
    alias: {
      "@": path.resolve(__dirname, "frontend"),
    },
  },
  test: {
    globals: true,
    environment: "happy-dom",
    setupFiles: ["./vitest.setup.ts"],
    include: ["**/*.{test,spec}.{js,ts,jsx,tsx}"],
    exclude: ["**/node_modules/**", "**/dist/**", "tests/e2e/**", "tests/pwa/**"],
    css: true, // Handle CSS imports
  },
});
