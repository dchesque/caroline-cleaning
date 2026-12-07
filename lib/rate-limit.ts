// lib/rate-limit.ts
// Centralized in-memory rate limiter with auto-cleanup

// In-memory layer (fast, per-instance)
const memoryMap = new Map<string, { count: number; timestamp: number }>()

// Periodic cleanup of expired entries (prevent memory leak)
const CLEANUP_INTERVAL = 5 * 60_000 // 5 minutes
let lastCleanup = Date.now()

function cleanupExpiredEntries(windowMs: number): void {
  const now = Date.now()
  if (now - lastCleanup < CLEANUP_INTERVAL) return
  lastCleanup = now

  for (const [key, entry] of memoryMap) {
    if (now - entry.timestamp > windowMs * 2) {
      memoryMap.delete(key)
    }
  }
}

export interface RateLimitConfig {
  /** Unique prefix for this limiter (e.g., 'chat', 'contact') */
  prefix: string
  /** Max requests per window */
  limit: number
  /** Window duration in ms */
  windowMs: number
}

export function checkRateLimit(
  ip: string,
  config: RateLimitConfig
): boolean {
  const key = `${config.prefix}:${ip}`
  const now = Date.now()

  cleanupExpiredEntries(config.windowMs)

  const entry = memoryMap.get(key)

  if (!entry || now - entry.timestamp > config.windowMs) {
    memoryMap.set(key, { count: 1, timestamp: now })
    return true
  }

  if (entry.count >= config.limit) {
    return false
  }

  entry.count++
  return true
}

/**
 * Rate limit configurations for all endpoints.
 */
export const RATE_LIMITS = {
  chat: { prefix: 'chat', limit: 20, windowMs: 60_000 } as RateLimitConfig,
  leadChat: { prefix: 'lead-chat', limit: 20, windowMs: 60_000 } as RateLimitConfig,
  contact: { prefix: 'contact', limit: 5, windowMs: 10 * 60_000 } as RateLimitConfig,
  api: { prefix: 'api', limit: 100, windowMs: 60_000 } as RateLimitConfig,
  slots: { prefix: 'slots', limit: 30, windowMs: 60_000 } as RateLimitConfig,
  admin: { prefix: 'admin', limit: 60, windowMs: 60_000 } as RateLimitConfig,
  tracking: { prefix: 'tracking', limit: 120, windowMs: 60_000 } as RateLimitConfig,
} as const

/**
 * Helper: extract client IP from request headers.
 *
 * Order: `cf-connecting-ip` (Cloudflare), then, only when the app is behind a
 * proxy we control (`TRUST_PROXY=1`, e.g. Easypanel, or `VERCEL=1`): `x-real-ip`,
 * then the LAST `x-forwarded-for` item (the one our proxy appended; earlier
 * items are client-supplied and forgeable). Otherwise `'unknown'`.
 */
export function getClientIp(request: Request): string {
  const header = (name: string) => request.headers.get(name)?.trim() || ''

  const cf = header('cf-connecting-ip')
  if (cf) return cf

  if (process.env.TRUST_PROXY === '1' || process.env.VERCEL === '1') {
    const real = header('x-real-ip')
    if (real) return real
    const last = header('x-forwarded-for').split(',').pop()?.trim()
    if (last) return last
  }

  return 'unknown'
}
