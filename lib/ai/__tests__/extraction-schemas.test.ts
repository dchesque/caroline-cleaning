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
  it('a field that does not fit becomes null; a missing required part fails', () => {
    const val = (type: keyof typeof EXTRACTION_SCHEMAS, v: unknown) => {
      const r = EXTRACTION_SCHEMAS[type].safeParse(v)
      return r.success ? r.data : 'FAIL'
    }
    expect(val('date', { date: 'next friday' })).toEqual({ date: null })
    expect(val('service_type', { service_type: 'deep_cleaning' })).toEqual({ service_type: null })
    expect(val('time', { time: '2pm' })).toEqual({ time: null })
    expect(val('appointment_selection', { index: 0 })).toEqual({ index: null })
    expect(val('preference', { canal: 'email' })).toEqual({ canal: null })
    expect(val('client_update', {})).toBe('FAIL')
    expect(val('client_update', { updates: 'nope' })).toBe('FAIL')
    expect(val('addons_selection', {})).toBe('FAIL')
  })
  it('one bad optional field does not discard the good ones', () => {
    for (const zip of ['', '28202-1234', 12345]) {
      const r = EXTRACTION_SCHEMAS.address.safeParse({ address: '9 Oak Ave, Charlotte, NC 28202', zip_code: zip })
      expect(r.success && r.data).toEqual({ address: '9 Oak Ave, Charlotte, NC 28202', zip_code: null })
    }
    const u = EXTRACTION_SCHEMAS.client_update.safeParse({ updates: { name: 'Ann', email: 'nope' } })
    expect(u.success && u.data).toEqual({ updates: { name: 'Ann', email: null } })
  })
})
