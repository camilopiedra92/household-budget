import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    include: ["*.test.ts", "packages/*/src/**/*.test.ts", "packages/*/scripts/**/*.test.ts"],
    tags: [
      {
        name: "bench",
        description: "Timing checks (SC-006, SC-007); left out of `pnpm check:fast`.",
      },
    ],
  },
});
