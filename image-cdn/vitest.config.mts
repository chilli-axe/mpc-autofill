import { defineConfig } from "vitest/config";
import { cloudflareTest } from "@cloudflare/vitest-plugin";

const testSecrets = {
  GOOGLE_CLIENT_ID: "test-client",
  GOOGLE_CLIENT_SECRET: "test-secret",
  GOOGLE_REFRESH_TOKEN: "test-refresh-token",
};

// Wrangler checks required secrets before Miniflare applies its binding overrides.
Object.assign(process.env, testSecrets);

export default defineConfig({
  resolve: {
    alias: {
      "cloudflare:workflows": new URL(
        "src/__stubs__/cloudflare-workflows.ts",
        // @ts-ignore
        import.meta.url
      ).pathname,
    },
  },
  plugins: [
    cloudflareTest({
      miniflare: { bindings: testSecrets },
      wrangler: { configPath: "./wrangler.toml" },
    }),
  ],
});
