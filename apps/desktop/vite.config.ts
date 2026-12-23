import { fileURLToPath } from "node:url";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vitest/config";

export default defineConfig({
  plugins: [react()],
  clearScreen: false,
  resolve: { alias: { "~": fileURLToPath(new URL("src", import.meta.url)) } },
  server: {
    port: 5183,
    strictPort: true,
    watch: { ignored: ["**/src-tauri/**"] },
  },
  test: { include: ["tests/**/*.test.ts"] },
  build: {
    // WebView2 and WebKitGTK are current. Safari 15 is what macOS 11 and 12 can have.
    target: ["chrome111", "safari15"],
    chunkSizeWarningLimit: 1200,
  },
});
