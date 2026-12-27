import nextJest from "next/jest.js";

// Add any custom config to be passed to Jest
/** @type {import('jest').Config} */
const customJestConfig = {
  // Add more setup options before each test is run
  setupFilesAfterEnv: ["<rootDir>/jest.setup.ts"],

  // https://mswjs.io/docs/migrations/1.x-to-2.x#requestresponsetextencoder-is-not-defined-jest
  testEnvironment: "jest-fixed-jsdom",
  // https://mswjs.io/docs/migrations/1.x-to-2.x#cannot-find-module-mswnode-jsdom
  testEnvironmentOptions: {
    customExportConditions: [""],
  },
  injectGlobals: true,
  testTimeout: 20_000,
  maxWorkers: 4,
  // Ignore Playwright tests directory
  testPathIgnorePatterns: ["/node_modules/", "/tests/"],
  // Only match Jest test files (not Playwright .spec.ts files)
  testMatch: ["**/*.test.ts", "**/*.test.tsx"],
};

const createJestConfig = nextJest({
  // Provide the path to your Next.js app to load next.config.js and .env files in your test environment
  dir: "./",
});

export default createJestConfig(customJestConfig);
