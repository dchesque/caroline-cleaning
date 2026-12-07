import { EXTRACTION_SCHEMAS } from '../llm'

describe('EXTRACTION_SCHEMAS', () => {
  const ok = (type: keyof typeof EXTRACTION_SCHEMAS, v: unknown) => EXTRACTION_SCHEMAS[type].safeParse(v).success

  it('accepts what the prompts ask for', () => {
    expect(ok('date', { date: '2026-12-11' })).toBe(true)
    expect(ok('date', { date: null })).toBe(true)
    expect(ok('service_type', { service_type: 'deep' })).toBe(true)
    expect(ok('appointment_selection', { index: 2 })).toBe(true)
    expect(ok('client_update', { updates: { name: 'Ann' } })).toBe(true)
  })
  it('rejects what does not fit', () => {
    expect(ok('date', { date: 'next friday' })).toBe(false)
    expect(ok('service_type', { service_type: 'deep_cleaning' })).toBe(false)
    expect(ok('time', { time: '2pm' })).toBe(false)
    expect(ok('appointment_selection', { index: 0 })).toBe(false)
    expect(ok('preference', { canal: 'email' })).toBe(false)
    expect(ok('client_update', { updates: { email: 'nope' } })).toBe(false)
    expect(ok('client_update', {})).toBe(false)
  })
})
