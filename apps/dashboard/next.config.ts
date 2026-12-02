import type { NextConfig } from "next";

const api = process.env.PITWALL_API_URL ?? "http://127.0.0.1:4000";

const nextConfig: NextConfig = {
  env: { PITWALL_API_URL: api },
};

export default nextConfig;
