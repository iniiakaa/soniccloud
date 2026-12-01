import type { NextConfig } from "next";

const goApiOrigin = (process.env.GO_API_URL || "http://localhost:8000").replace(/\/+$/, "");

const nextConfig: NextConfig = {
  async rewrites() {
    return [
      {
        source: "/api/:path*",
        destination: `${goApiOrigin}/api/:path*`,
      },
      {
        source: "/invite/:path*",
        destination: `${goApiOrigin}/invite/:path*`,
      },
    ];
  },
};

export default nextConfig;
