import { defineConfig } from "vitest/config";
import react from "@vitejs/plugin-react";
import path from "node:path";

export default defineConfig({
  plugins: [react()],
  test: {
    // Windows machines here are slow to boot a fresh forked process per test file, which
    // made the run fail with "Timeout waiting for worker to respond". Threads boot fast and
    // one file at a time keeps the total worker churn low.
    pool: "threads",
    fileParallelism: false,
    environment: "jsdom",
    globals: true,
    setupFiles: ["./src/test/setup.ts"],
    include: ["src/**/*.{test,spec}.{ts,tsx}"],
  },
  resolve: {
    alias: { "@": path.resolve(__dirname, "./src") },
  },
});
