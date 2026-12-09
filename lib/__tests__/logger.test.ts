import { redact, logger } from '../logger'

describe('redact', () => {
  it('redacts personal keys at any depth and keeps the rest', () => {
    const out = redact({ phone: '7045551234', nested: { nome: 'Ana' }, leadId: 'abc', zip: '29708' }) as Record<string, unknown>
    expect(out).toEqual({ phone: '[redacted]', nested: { nome: '[redacted]' }, leadId: 'abc', zip: '29708' })
  })

  it('reaches objects inside arrays', () => {
    expect(redact({ list: [{ email: 'a@b.c', id: 1 }] })).toEqual({ list: [{ email: '[redacted]', id: 1 }] })
  })

  it('does not mutate the input', () => {
    const input = { phone: '1', nested: { name: 'Ana' } }
    redact(input)
    expect(input).toEqual({ phone: '1', nested: { name: 'Ana' } })
  })

  it('survives circular references and still redacts', () => {
    const a: Record<string, unknown> = { id: 1, phone: '7045551234' }
    a.self = a
    const out = redact(a) as Record<string, unknown>
    expect(out.phone).toBe('[redacted]')
    expect(out.id).toBe(1)
    expect(out.self).toBe('[circular]')
  })

  it('replaces anything beyond the depth cap with a marker', () => {
    let deep: unknown = { leaf: 1 }
    for (let i = 0; i < 1000; i++) deep = { child: deep }
    expect(JSON.stringify(redact(deep))).toContain('[max-depth]')
    expect(JSON.stringify(redact(deep))).not.toContain('leaf')
  })

  it('keeps Error, Date, null and undefined', () => {
    const err = new Error('boom')
    const date = new Date()
    const out = redact({ err, date, n: null, u: undefined }) as Record<string, unknown>
    expect(out.err).toBe(err)
    expect(out.date).toBe(date)
    expect(out.n).toBeNull()
    expect(out.u).toBeUndefined()
  })

  it('matches name exactly but not fieldName / hasName', () => {
    expect(redact({ name: 'Ana' })).toEqual({ name: '[redacted]' })
    expect(redact({ fieldName: 'zip', hasName: true })).toEqual({ fieldName: 'zip', hasName: true })
  })

  it('redacts non-string values whole', () => {
    expect(redact({ address: { street: 'x' }, content: 5 })).toEqual({ address: '[redacted]', content: '[redacted]' })
  })
})

describe('logger', () => {
  it('prints redacted context', () => {
    const spy = jest.spyOn(console, 'log').mockImplementation(() => {})
    logger.info('x', { phone: '7045551234', nested: { nome: 'Ana' }, leadId: 'abc', zip: '29708' })
    const printed = JSON.stringify(spy.mock.calls)
    spy.mockRestore()
    expect(printed).toContain('[redacted]')
    expect(printed).not.toContain('7045551234')
    expect(printed).not.toContain('Ana')
    expect(printed).toContain('abc')
    expect(printed).toContain('29708')
  })
})
