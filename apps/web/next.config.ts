import type { NextConfig } from "next"
import { buildAppSecurityHeaders } from "./lib/server/security-headers"

const nextConfig: NextConfig = {
  poweredByHeader: false,
  async headers() {
    return [
      {
        source: "/:path*",
        headers: buildAppSecurityHeaders(),
      },
    ]
  },
}

export default nextConfig
