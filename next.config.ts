
import type { NextConfig } from "next";

const stagingImportEnabled =
  process.env.KDEALS_IMPORT_EXECUTION === "staging" &&
  process.env.NEXT_PUBLIC_SUPABASE_URL === "https://ncjtivoghlbbqlkfxrzs.supabase.co";

const nextConfig: NextConfig = {
  cacheComponents: true,
  partialPrefetching: true,
  ...(stagingImportEnabled && {
    experimental: { serverActions: { bodySizeLimit: "10mb" } },
  }),

  images: {
    remotePatterns: [
      {
        protocol: "https",
        hostname: "ncjtivoghlbbqlkfxrzs.supabase.co",
        pathname: "/storage/v1/object/sign/**",
      },
      {
        protocol: "https",
        hostname: "ncjtivoghlbbqlkfxrzs.supabase.co",
        pathname: "/storage/v1/object/public/**",
      },
      {
        protocol: "https",
        hostname: "lxqwlxnysrsryprqnbxq.supabase.co",
        pathname: "/storage/v1/object/sign/**",
      },
      {
        protocol: "https",
        hostname: "lxqwlxnysrsryprqnbxq.supabase.co",
        pathname: "/storage/v1/object/public/**",
      },
    ],
  },

  turbopack: {
    rules: {
      "*.css": {
        loaders: ["@tailwindcss/turbopack"],
        as: "*.css",
      },
    },
  },
};

export default nextConfig;
