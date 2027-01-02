import assert from "node:assert/strict"
import test from "node:test"
import { buildAppSecurityHeaders } from "../lib/server/security-headers.ts"

test("buildAppSecurityHeaders includes core security headers and HSTS in production", () => {
  const headers = buildAppSecurityHeaders({ isProduction: true })
  const byKey = new Map(headers.map((h) => [h.key, h.value]))

  assert.equal(byKey.get("X-Content-Type-Options"), "nosniff")
  assert.equal(byKey.get("X-Frame-Options"), "DENY")
  assert.equal(byKey.get("Referrer-Policy"), "strict-origin-when-cross-origin")
  assert.equal(
    byKey.get("Strict-Transport-Security"),
    "max-age=31536000; includeSubDomains"
  )

  const permissions = byKey.get("Permissions-Policy") ?? ""
  assert.match(permissions, /camera=\(self\)/)
  assert.match(permissions, /microphone=\(self\)/)
  assert.match(permissions, /display-capture=\(self\)/)
  assert.match(permissions, /geolocation=\(\)/)
})

test("buildAppSecurityHeaders omits HSTS in non-production local development", () => {
  const headers = buildAppSecurityHeaders({ isProduction: false })
  const byKey = new Map(headers.map((h) => [h.key, h.value]))

  assert.equal(byKey.get("X-Content-Type-Options"), "nosniff")
  assert.equal(byKey.get("X-Frame-Options"), "DENY")
  assert.equal(byKey.has("Strict-Transport-Security"), false)
})
