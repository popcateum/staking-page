import { defineConfig } from "vitest/config";
export default defineConfig({
  test: {
    include: ["tests/contracts/*.test.ts"],
    hookTimeout: 60_000,
    testTimeout: 30_000,
    fileParallelism: false,
  },
});
