import { createHash } from 'crypto'
import { generateEventId, normalizeCity } from '@/lib/tracking/utils'
import { hashData } from '@/lib/tracking/meta-capi'

jest.mock('@/lib/supabase/server', () => ({ createAdminClient: jest.fn() }))

describe('tracking utils', () => {
  it('generateEventId returns evt_ + uuid', () => {
    expect(generateEventId()).toMatch(/^evt_[0-9a-f-]{36}$/)
  })

  it('hashData normalizes and hashes with sha256', () => {
    expect(hashData(' A@B.com ')).toBe(createHash('sha256').update('a@b.com').digest('hex'))
  })

  it('hashData returns empty string for empty input', () => {
    expect(hashData('')).toBe('')
  })

  // Meta matches the city as letters only, without the state the form's placeholder suggests
  it.each([
    ['Fort Mill, SC', 'fortmill'],
    [' Charlotte ', 'charlotte'],
    ['Rock-Hill', 'rockhill'],
    ['28202', ''],
  ])('normalizeCity(%j) is %j', (input, expected) => {
    expect(normalizeCity(input)).toBe(expected)
  })
})
