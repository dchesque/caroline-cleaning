// lib/ai/state-machine/validators.ts
// Helper functions for validation and normalization
import { createHash } from 'crypto'
import { formatPhoneUS } from '@/lib/formatters'
import { todayNY } from '@/lib/utils'

/**
 * Extract a US phone number from free text using regex.
 * Handles formats: 7041234567, (704) 123-4567, 704-123-4567, +17041234567, etc.
 * Returns the raw extracted string or null if no phone found.
 */
export function extractPhoneFromText(text: string): string | null {
  if (!text) return null
  // Match +1XXXXXXXXXX, 1XXXXXXXXXX, (XXX) XXX-XXXX, XXX-XXX-XXXX, XXXXXXXXXX
  const patterns = [
    /(?<!\d)\+?1[-.\s]?\(?\d{3}\)?[-.\s]?\d{3}[-.\s]?\d{4}(?!\d)/,
    /(?<!\d)\(?\d{3}\)?[-.\s]?\d{3}[-.\s]?\d{4}(?!\d)/,
    /(?<!\d)\d{10,11}(?!\d)/,
  ]
  for (const pattern of patterns) {
    const match = text.match(pattern)
    if (match) return match[0]
  }
  return null
}

export { normalizePhone } from '@/lib/formatters'

/** What the session keeps of a texted code: its hash, salted with the session id. Never the code. */
export function hashVerificationCode(code: string, sessionId: string): string {
  return createHash('sha256').update(code + sessionId).digest('hex')
}

/**
 * Format a 10-digit phone number as (XXX) XXX-XXXX; anything else is returned unchanged.
 */
export function formatPhone(phone: string): string {
  return phone.length === 10 ? formatPhoneUS(phone) : phone
}

/**
 * Extract a 5-digit US ZIP code from an address string.
 * Returns the ZIP or null if not found.
 */
export function extractZipFromAddress(address: string): string | null {
  if (!address) return null
  // The LAST 5-digit group: "12345 Main St, Charlotte NC 28277" is 28277. A lone leading
  // group is a house number, not a ZIP.
  const re = /\b(\d{5})(?:-\d{4})?\b/g
  const found: { zip: string; index: number }[] = []
  for (let m = re.exec(address); m; m = re.exec(address)) found.push({ zip: m[1], index: m.index })
  const last = found[found.length - 1]
  if (!last) return null
  if (found.length === 1 && last.index === address.length - address.trimStart().length) return null
  return last.zip
}

/**
 * Check if a date string (YYYY-MM-DD) is in the future compared to today in NY timezone.
 */
export function isFutureDate(dateStr: string): boolean {
  return dateStr >= todayNY()
}

/**
 * Check if a date string (YYYY-MM-DD) falls on a Sunday.
 */
export function isSunday(dateStr: string): boolean {
  // Parse as noon UTC to avoid timezone shifting the day
  const date = new Date(dateStr + 'T12:00:00Z')
  return date.getUTCDay() === 0
}

/**
 * Return the default duration in minutes for a given service type.
 */
export function getDurationForService(serviceType: string): number {
  const durations: Record<string, number> = {
    visit: 60,
    regular: 120,
    deep: 180,
    deep_cleaning: 180,
    move_in_out: 240,
    move_in: 240,
    move_out: 240,
    post_construction: 240,
    office: 120,
  }

  const key = serviceType.toLowerCase().replace(/[\s-]/g, '_')
  return durations[key] ?? 120
}
