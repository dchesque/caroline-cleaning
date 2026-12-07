import { normalizePhone, formatPhoneUS } from '../formatters'

describe('normalizePhone', () => {
  it('strips mask and +1 to exactly 10 digits', () => {
    expect(normalizePhone('(704) 555-1234')).toBe('7045551234')
    expect(normalizePhone('+1 704.555.1234')).toBe('7045551234')
    expect(normalizePhone('17045551234')).toBe('7045551234')
  })

  it('returns null for anything else', () => {
    expect(normalizePhone('704555123')).toBeNull()
    expect(normalizePhone('27045551234')).toBeNull()
    expect(normalizePhone('')).toBeNull()
  })
})

describe('formatPhoneUS', () => {
  it('formats 10 digits', () => {
    expect(formatPhoneUS('7045551234')).toBe('(704) 555-1234')
  })

  it('tolerates null/undefined and legacy 11-digit values', () => {
    expect(formatPhoneUS(null)).toBe('')
    expect(formatPhoneUS(undefined)).toBe('')
    expect(formatPhoneUS('17045551234')).toBe('(704) 555-1234')
  })
})
