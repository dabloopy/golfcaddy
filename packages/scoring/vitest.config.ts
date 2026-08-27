import { defineConfig } from "vitest/config";

// packages/scoring is pure TypeScript with NO React Native imports (CLAUDE.md rule #2) — this
// config deliberately uses the plain "node" environment, not jsdom/react-native, so a stray RN
// import would blow up the test run itself, not just the mechanical guard in
// test/import-boundary.test.ts.
export default defineConfig({
  test: {
    environment: "node",
    include: ["test/**/*.test.ts"],
    reporters: process.env.GITHUB_ACTIONS ? ["dot", "github-actions"] : ["default"],
  },
});
