// lib/rate-limit.ts
// Centralized in-memory rate limiter with auto-cleanup

// In-memory layer (fast, per-instance)
const memoryMap = new Map<string, { count: number; timestamp: number; windowMs: number }>()

// Periodic cleanup of expired entries (prevent memory leak)
const CLEANUP_INTERVAL = 5 * 60_000 // 5 minutes
let lastCleanup = Date.now()

function cleanupExpiredEntries(): void {
  const now = Date.now()
  if (now - lastCleanup < CLEANUP_INTERVAL) return
  lastCleanup = now

  // Each entry expires by its OWN window: a 1-minute limiter must not wipe the 1-hour booking counter
  for (const [key, entry] of memoryMap) {
    if (now - entry.timestamp > entry.windowMs * 2) {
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

  cleanupExpiredEntries()

  const entry = memoryMap.get(key)

  if (!entry || now - entry.timestamp > config.windowMs) {
    memoryMap.set(key, { count: 1, timestamp: now, windowMs: config.windowMs })
    return true
  }

  if (entry.count >= config.limit) {
    return false
  }

  entry.count++
  return true
}

/** True when the next `checkRateLimit(ip, config)` would be refused. Counts nothing. */
export function isRateLimited(ip: string, config: RateLimitConfig): boolean {
  const entry = memoryMap.get(`${config.prefix}:${ip}`)
  return !!entry && Date.now() - entry.timestamp <= config.windowMs && entry.count >= config.limit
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
  // Visits created from the chat: 3 per hour per IP (counted in CarolServices.createAppointment, right before the insert)
  booking: { prefix: 'booking', limit: 3, windowMs: 60 * 60_000 } as RateLimitConfig,
  // Verification codes texted from the chat: 3 per hour per phone number (the key is the phone, not an IP)
  smsCode: { prefix: 'sms-code', limit: 3, windowMs: 60 * 60_000 } as RateLimitConfig,
  // ...and 30 per hour for the whole process, whatever the phone: always counted under SMS_CODE_GLOBAL_KEY
  smsCodeGlobal: { prefix: 'sms-code-all', limit: 30, windowMs: 60 * 60_000 } as RateLimitConfig,
} as const

/** The one key of `RATE_LIMITS.smsCodeGlobal`: no phone and no IP in it. */
export const SMS_CODE_GLOBAL_KEY = 'all'

/**
 * Helper: extract client IP from request headers.
 *
 * Every header here is client-forgeable unless a proxy we control sets it, so
 * each is gated by an env flag:
 *   1. `cf-connecting-ip` only with `TRUST_CLOUDFLARE=1` (Cloudflare in front).
 *   2. With `TRUST_PROXY=1` (e.g. Easypanel) or `VERCEL=1`: the LAST non-empty
 *      `x-forwarded-for` item (what our proxy appended; earlier items are
 *      client-supplied), else `x-real-ip`.
 *   3. Otherwise `'unknown'`.
 */
export function getClientIp(request: Request): string {
  const header = (name: string) => request.headers.get(name)?.trim() || ''

  if (process.env.TRUST_CLOUDFLARE === '1') {
    const cf = header('cf-connecting-ip')
    if (cf) return cf
  }

  if (process.env.TRUST_PROXY === '1' || process.env.VERCEL === '1') {
    const last = header('x-forwarded-for')
      .split(',')
      .map((p) => p.trim())
      .filter(Boolean)
      .pop()
    if (last) return last
    const real = header('x-real-ip')
    if (real) return real
  }

  return 'unknown'
}
