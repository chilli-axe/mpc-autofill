import { withSentryConfig } from "@sentry/nextjs/config";

/** @type {import('next').NextConfig} */
export const nextConfig = {
  transpilePackages: process.env.NODE_ENV === "test" ? ["until-async"] : [],
  output: "export",
  images: { unoptimized: true },
  compiler: { styledComponents: true },
  reactStrictMode: true,
};

export default withSentryConfig(nextConfig, {
  // For all available options, see:
  // https://www.npmjs.com/package/@sentry/webpack-plugin#options

  org: "nicholas-de-paola-3af166ac6",
  project: "mpc-autofill",

  // Only print logs for uploading source maps in CI
  silent: !process.env.CI,

  // For all available options, see:
  // https://docs.sentry.io/platforms/javascript/guides/nextjs/manual-setup/

  // Upload a larger set of source maps for prettier stack traces (increases build time)
  widenClientFileUpload: true,
});
