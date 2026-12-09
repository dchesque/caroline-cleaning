import { formatCurrency, todayNY } from '../utils'
import { formatDate } from '../format-date'

describe('formatDate', () => {
  it('keeps date-only values on the same day', () => {
    expect(formatDate('2026-12-07')).toBe('07/12/2026')
  })
  it('accepts short and long aliases without throwing', () => {
    expect(formatDate('2026-12-07', 'short')).toMatch(/7/)
    expect(formatDate('2026-12-07', 'long')).toMatch(/2026/)
  })
  it('returns empty string for empty or invalid values', () => {
    expect(formatDate('')).toBe('')
    expect(formatDate('not-a-date')).toBe('')
  })
})

describe('formatCurrency', () => {
  it('prints USD the same way on every call', () => {
    const cases: [number, string][] = [
      [0, '$0.00'],
      [0.1, '$0.10'],
      [12.34, '$12.34'],
      [1234.5, '$1,234.50'],
      [1000000, '$1,000,000.00'],
      [-12.34, '-$12.34'],
      [-1000, '-$1,000.00'],
      [99.999, '$100.00'],
    ]
    for (const [value, text] of cases) expect(formatCurrency(value)).toBe(text)
    // second pass: the shared formatter keeps no state between calls
    for (const [value, text] of cases) expect(formatCurrency(value)).toBe(text)
  })
})

describe('todayNY', () => {
  it('uses the New York calendar day', () => {
    expect(todayNY(new Date('2026-12-08T03:30:00Z'))).toBe('2026-12-07')
    expect(todayNY(new Date('2026-12-08T05:30:00Z'))).toBe('2026-12-08')
  })
  it('follows daylight saving time and the default "now"', () => {
    expect(todayNY(new Date('2026-07-01T03:30:00Z'))).toBe('2026-06-30')
    expect(todayNY(new Date('2026-07-01T04:30:00Z'))).toBe('2026-07-01')
    expect(todayNY()).toMatch(/^\d{4}-\d{2}-\d{2}$/)
  })
})
