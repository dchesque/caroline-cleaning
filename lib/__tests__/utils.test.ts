import { todayNY } from '../utils'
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

describe('todayNY', () => {
  it('uses the New York calendar day', () => {
    expect(todayNY(new Date('2026-12-08T03:30:00Z'))).toBe('2026-12-07')
    expect(todayNY(new Date('2026-12-08T05:30:00Z'))).toBe('2026-12-08')
  })
})
