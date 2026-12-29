import { configDefaults, defineConfig } from "vitest/config";
import path from "path";

// Snapshots and date labels were recorded on Alex's Mac (US Eastern). Every run uses that zone, so a
// UTC cloud container or CI runner renders the same "Created"/"Last updated" times.
process.env.TZ = "America/New_York";

export default defineConfig({
  test: {
    globals: true,
    // Keep concurrent local chats from starting one test worker per CPU core. CI runners use
    // every core; a solo local run can too with `npm test -- --maxWorkers=4`.
    maxWorkers: process.env.CI ? undefined : 2,
    minWorkers: 1,
    // Installer analytics and the landing page use node:test, run by their own test scripts.
    exclude: [...configDefaults.exclude, "scripts/install/.build/**", "scripts/install/analytics/*.test.mjs", "landing-page/tests/**", "scripts/rym/*.test.mjs", "scripts/release/*.test.mjs", "scripts/build/*.test.mjs",
      // Public repository only: node:test checks for its Spotify-compatibility workflow.
      ".github/scripts/*.test.mjs"],
    environment: "jsdom",
    setupFiles: ["./src/tests/setup.ts"],
    onConsoleLog: (log) => {
      // Suppress React act warnings in tests
      if (log.includes("Warning: An update to") && log.includes("was not wrapped in act")) {
        return false;
      }
    },

    testTimeout: 10000,
    hookTimeout: 10000,
    css: true,

    coverage: {
      provider: "v8",
      reporter: ["text", "json", "html"],
      exclude: ["node_modules/", "src/tests/", "**/*.d.ts", "**/*.config.*"],
    },
  },
  resolve: {
    alias: {
      "@/package": path.resolve(__dirname, "./package.json"),
      "@": path.resolve(__dirname, "./src"),
    },
  },
});
