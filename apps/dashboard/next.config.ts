import path from "node:path";
import { fileURLToPath } from "node:url";
import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  output: "standalone",
  // Gzip holds SSE frames until the buffer fills, so live snapshots arrive in a lump.
  // Traefik in front of the VPS can compress ordinary pages.
  compress: false,
  outputFileTracingRoot: path.join(path.dirname(fileURLToPath(import.meta.url)), "../.."),
  async headers() {
    return [
      {
        source: "/pitwall-api/v1/sessions/:sessionKey/stream",
        headers: [
          { key: "X-Accel-Buffering", value: "no" },
          { key: "Cache-Control", value: "no-cache, no-transform" },
        ],
      },
    ];
  },
};

export default nextConfig;
