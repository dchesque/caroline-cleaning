// lib/auth/__tests__/validation.test.ts
// Unit tests for password validation rules.
// Rules mirror the Supabase email provider config:
// min 12 chars (same as lib/security/password.ts), lowercase, uppercase, digit, symbol.

import { validatePassword } from '../validation'

describe('validatePassword', () => {
  it('returns all rules false for empty string', () => {
    const { rules, valid } = validatePassword('')
    expect(rules.minLength).toBe(false)
    expect(rules.lowercase).toBe(false)
    expect(rules.uppercase).toBe(false)
    expect(rules.digit).toBe(false)
    expect(rules.symbol).toBe(false)
    expect(valid).toBe(false)
  })

  it('flags minLength false for 11 chars and true for 12', () => {
    expect(validatePassword('Ab1!abcdefg').rules.minLength).toBe(false)
    expect(validatePassword('Ab1!abcdefgh').rules.minLength).toBe(true)
  })

  it('detects lowercase letters', () => {
    expect(validatePassword('ABCDEFGHIJK1!').rules.lowercase).toBe(false)
    expect(validatePassword('ABCDEFGHIJa1!').rules.lowercase).toBe(true)
  })

  it('detects uppercase letters', () => {
    expect(validatePassword('abcdefghijk1!').rules.uppercase).toBe(false)
    expect(validatePassword('abcdefghijA1!').rules.uppercase).toBe(true)
  })

  it('detects digits', () => {
    expect(validatePassword('abcdefghijA!').rules.digit).toBe(false)
    expect(validatePassword('abcdefghijA1!').rules.digit).toBe(true)
  })

  it('detects symbols (non-alphanumeric)', () => {
    expect(validatePassword('abcdefghijA1').rules.symbol).toBe(false)
    expect(validatePassword('abcdefghijA1!').rules.symbol).toBe(true)
    expect(validatePassword('abcdefghijA1@').rules.symbol).toBe(true)
    expect(validatePassword('abcdefghijA1 ').rules.symbol).toBe(true) // space counts
  })

  it('returns valid=true only when all five rules pass', () => {
    expect(validatePassword('Abcdefghijk1!').valid).toBe(true)
    expect(validatePassword('Abcdefg1!').valid).toBe(false)     // 9 chars: the old 8-char rule
    expect(validatePassword('abcdefghijk1!').valid).toBe(false) // no upper
    expect(validatePassword('ABCDEFGHIJK1!').valid).toBe(false) // no lower
    expect(validatePassword('Abcdefghijkl!').valid).toBe(false) // no digit
    expect(validatePassword('Abcdefghijk12').valid).toBe(false) // no symbol
  })

  it('agrees with lib/security/password.ts on 4+ repeated characters', () => {
    expect(validatePassword('Abcdefgh1!!!!').valid).toBe(false)
  })
})
