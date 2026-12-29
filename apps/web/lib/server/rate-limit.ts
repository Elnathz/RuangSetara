import { createHash } from "node:crypto"

export interface RateLimitResult {
  allowed: boolean
  remaining: number
  retryAfterSeconds: number
}

interface BucketEntry {
  timestamps: number[]
}

const MAX_BUCKETS = 5_000

export class SlidingWindowRateLimiter {
  private readonly buckets = new Map<string, BucketEntry>()
  private readonly maxAttempts: number
  private readonly windowMs: number

  constructor(maxAttempts: number, windowMs: number) {
    this.maxAttempts = maxAttempts
    this.windowMs = windowMs
  }

  check(rawKey: string, nowMs = Date.now()): RateLimitResult {
    const key = createHash("sha256").update(rawKey).digest("hex")
    const windowStart = nowMs - this.windowMs
    const existing = this.buckets.get(key)
    const recent = existing
      ? existing.timestamps.filter((ts) => ts > windowStart)
      : []

    if (recent.length >= this.maxAttempts) {
      const oldestInWindow = recent[0] ?? nowMs
      const retryAfterMs = Math.max(1_000, oldestInWindow + this.windowMs - nowMs)
      this.buckets.set(key, { timestamps: recent })
      return {
        allowed: false,
        remaining: 0,
        retryAfterSeconds: Math.ceil(retryAfterMs / 1_000),
      }
    }

    recent.push(nowMs)
    this.buckets.set(key, { timestamps: recent })
    this.pruneIfNeeded(nowMs)

    return {
      allowed: true,
      remaining: Math.max(0, this.maxAttempts - recent.length),
      retryAfterSeconds: 0,
    }
  }

  reset(): void {
    this.buckets.clear()
  }

  private pruneIfNeeded(nowMs: number): void {
    if (this.buckets.size <= MAX_BUCKETS) return
    const windowStart = nowMs - this.windowMs
    for (const [key, entry] of this.buckets.entries()) {
      const recent = entry.timestamps.filter((ts) => ts > windowStart)
      if (recent.length === 0) {
        this.buckets.delete(key)
      } else {
        this.buckets.set(key, { timestamps: recent })
      }
    }
    // Hard cap: if still over MAX_BUCKETS after expiring old entries, evict oldest keys (Map insertion order).
    while (this.buckets.size > MAX_BUCKETS) {
      const oldestKey = this.buckets.keys().next().value
      if (oldestKey === undefined) break
      this.buckets.delete(oldestKey)
    }
  }
}

// TDD §17.1: Auth rate limit 10 attempts / 5 minutes per IP + account key.
export const authRateLimiter = new SlidingWindowRateLimiter(10, 5 * 60 * 1_000)

// TDD §17.1: Mutation rate limit 30 requests / minute per authenticated user.
export const mutationRateLimiter = new SlidingWindowRateLimiter(30, 60 * 1_000)

// TDD §17.1: Code resolve rate limit 20 requests / minute per user.
export const codeResolveRateLimiter = new SlidingWindowRateLimiter(20, 60 * 1_000)

// TDD §17.1: Studio upload init rate limit 3 requests / minute per user.
export const uploadInitRateLimiter = new SlidingWindowRateLimiter(3, 60 * 1_000)

export function extractClientIp(request: Request): string {
  const forwarded = request.headers.get("x-forwarded-for")
  if (forwarded) {
    const first = forwarded.split(",")[0]?.trim()
    if (first) return first
  }
  const realIp = request.headers.get("x-real-ip")?.trim()
  if (realIp) return realIp
  return "unknown"
}
