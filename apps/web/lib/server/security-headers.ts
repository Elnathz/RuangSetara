export interface HttpHeaderEntry {
  key: string
  value: string
}

/**
 * Default HTTP security headers applied to all Next.js routes (WBS S4-04 / NF-04).
 * Permissions-Policy explicitly keeps camera, microphone, and display-capture
 * enabled for same-origin Live WebRTC and screen sharing.
 */
export function buildAppSecurityHeaders(
  options: { isProduction?: boolean } = {}
): HttpHeaderEntry[] {
  const isProduction = options.isProduction ?? process.env.NODE_ENV === "production"

  const headers: HttpHeaderEntry[] = [
    { key: "X-Content-Type-Options", value: "nosniff" },
    { key: "X-Frame-Options", value: "DENY" },
    { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
    {
      key: "Permissions-Policy",
      value:
        "camera=(self), microphone=(self), display-capture=(self), geolocation=(), payment=(), usb=()",
    },
  ]

  if (isProduction) {
    headers.push({
      key: "Strict-Transport-Security",
      value: "max-age=31536000; includeSubDomains",
    })
  }

  return headers
}
