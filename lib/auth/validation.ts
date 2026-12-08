// lib/auth/validation.ts
// Pure password validation: the same rule as `lib/security/password.ts` (the profile screen),
// split into live-feedback flags:
// - Minimum 12 characters
// - At least one lowercase, uppercase, digit, and symbol
// - No 4+ repeated characters in a row
// Keep the Supabase Auth > Password minimum at 12 too: the reset form saves straight to Supabase.
//
// This is the single source of truth used by both `new-password-form.tsx`
// (for submit gating) and `password-requirements.tsx` (for live UI feedback).

import { validatePassword as validatePasswordRule } from '@/lib/security/password'

export interface PasswordRules {
  minLength: boolean
  lowercase: boolean
  uppercase: boolean
  digit: boolean
  symbol: boolean
  noRepeats: boolean
}

export interface PasswordValidationResult {
  rules: PasswordRules
  valid: boolean
}

export function validatePassword(pw: string): PasswordValidationResult {
  const rules: PasswordRules = {
    minLength: pw.length >= 12,
    lowercase: /[a-z]/.test(pw),
    uppercase: /[A-Z]/.test(pw),
    digit: /[0-9]/.test(pw),
    symbol: /[^A-Za-z0-9]/.test(pw),
    noRepeats: pw.length > 0 && !/(.)\1{3,}/.test(pw), // empty is not "green"
  }
  const valid =
    rules.minLength &&
    rules.lowercase &&
    rules.uppercase &&
    rules.digit &&
    rules.symbol &&
    rules.noRepeats &&
    validatePasswordRule(pw).valid
  return { rules, valid }
}
