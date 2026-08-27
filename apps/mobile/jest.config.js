/** @type {import('jest').Config} */
module.exports = {
  preset: "jest-expo",
  clearMocks: true,
  collectCoverageFrom: ["src/**/*.{ts,tsx}", "app/**/*.{ts,tsx}"],
  testPathIgnorePatterns: ["/node_modules/", "/src/db/migrations/"],
  // jest-expo spawns a worker per core. On a 2-core CI runner that reliably
  // segfaults (SIGSEGV / exit 139) before any test reports. Serialise there;
  // keep parallelism locally where there is headroom.
  maxWorkers: process.env.CI ? 1 : "50%",
};
