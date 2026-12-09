const select = jest.fn()
const maybeSingle = jest.fn()
const inFn = jest.fn()
const eqUpdate = jest.fn()
const update = jest.fn()
const from = jest.fn()

jest.mock('@/lib/supabase/server', () => ({ createAdminClient: () => ({ from }) }))
const headerMap = new Map<string, string>()
jest.mock('next/headers', () => ({ headers: async () => ({ get: (k: string) => headerMap.get(k) ?? null }) }))
jest.mock('@/lib/logger', () => ({ logger: { error: jest.fn(), warn: jest.fn(), info: jest.fn() } }))
const startContractPlan = jest.fn()
jest.mock('@/lib/services/recurrences', () => ({ startContractPlan: (...args: unknown[]) => startContractPlan(...args) }))

import { signContract } from '../actions'

const ID = '123e4567-e89b-42d3-a456-426614174000'
const PNG = 'data:image/png;base64,AAAA'
const PREFIX = 'data:image/png;base64,'

describe('signContract', () => {
  beforeEach(() => {
    jest.clearAllMocks()
    // update(...).eq(...).in(...).select('id')  /  select('status').eq(...).maybeSingle()
    inFn.mockReturnValue({ select })
    eqUpdate.mockReturnValue({ in: inFn })
    update.mockReturnValue({ eq: eqUpdate })
    from.mockReturnValue({
      update,
      select: () => ({ eq: () => ({ maybeSingle }) }),
    })
  })

  it('rejects a non-uuid id, a non-png payload, an empty payload and non-base64 characters without touching the db', async () => {
    expect(await signContract('not-a-uuid', PNG)).toEqual({ ok: false, error: 'invalid' })
    expect(await signContract(ID, 'data:text/html;base64,AAAA')).toEqual({ ok: false, error: 'invalid' })
    expect(await signContract(ID, PREFIX)).toEqual({ ok: false, error: 'invalid' })
    expect(await signContract(ID, PREFIX + 'AA"><script>')).toEqual({ ok: false, error: 'invalid' })
    expect(from).not.toHaveBeenCalled()
  })

  it('accepts exactly 300,000 characters and refuses 300,001', async () => {
    select.mockResolvedValue({ data: [{ id: ID }], error: null })
    expect(await signContract(ID, PREFIX + 'A'.repeat(300_000 - PREFIX.length))).toEqual({ ok: true })
    expect(await signContract(ID, PREFIX + 'A'.repeat(300_001 - PREFIX.length))).toEqual({ ok: false, error: 'invalid' })
    expect(update).toHaveBeenCalledTimes(1)
  })

  it('signs when the update returns a row, writing the right columns for the right id', async () => {
    select.mockResolvedValue({ data: [{ id: ID }], error: null })
    expect(await signContract(ID, PNG)).toEqual({ ok: true })
    expect(from).toHaveBeenCalledWith('contratos')
    expect(update).toHaveBeenCalledWith({
      assinatura_cliente: PNG,
      data_assinatura: expect.any(String),
      status: 'assinado',
      ip_assinatura: null,
    })
    expect(eqUpdate).toHaveBeenCalledWith('id', ID)
    expect(inFn).toHaveBeenCalledWith('status', ['pendente', 'enviado'])
  })

  it('records the IP our proxy reports, and nothing a client could forge', async () => {
    select.mockResolvedValue({ data: [{ id: ID }], error: null })
    headerMap.set('x-forwarded-for', '6.6.6.6, 203.0.113.7')
    await signContract(ID, PNG)
    expect(update).toHaveBeenLastCalledWith(expect.objectContaining({ ip_assinatura: null }))
    process.env.TRUST_PROXY = '1'
    try {
      await signContract(ID, PNG)
      expect(update).toHaveBeenLastCalledWith(expect.objectContaining({ ip_assinatura: '203.0.113.7' }))
    } finally {
      delete process.env.TRUST_PROXY
      headerMap.clear()
    }
  })

  it('the signature that is stored starts the plan of the contract, once: a refused or repeated one starts nothing', async () => {
    select.mockResolvedValue({ data: [{ id: ID }], error: null })
    await signContract(ID, PNG)
    expect(startContractPlan).toHaveBeenCalledTimes(1)
    expect(startContractPlan).toHaveBeenCalledWith(expect.anything(), ID)

    select.mockResolvedValue({ data: [], error: null })
    maybeSingle.mockResolvedValue({ data: { status: 'assinado' } })
    await signContract(ID, PNG)
    select.mockResolvedValue({ data: null, error: { code: 'XX000' } })
    await signContract(ID, PNG)
    expect(startContractPlan).toHaveBeenCalledTimes(1)
  })

  it('returns already_signed on the second submit and does not overwrite', async () => {
    select.mockResolvedValue({ data: [], error: null })
    maybeSingle.mockResolvedValue({ data: { status: 'assinado' } })
    expect(await signContract(ID, PNG)).toEqual({ ok: false, error: 'already_signed' })
    expect(update).toHaveBeenCalledTimes(1)
  })

  it('returns unavailable for an unknown id and for a cancelled contract', async () => {
    select.mockResolvedValue({ data: [], error: null })
    maybeSingle.mockResolvedValueOnce({ data: null })
    expect(await signContract(ID, PNG)).toEqual({ ok: false, error: 'unavailable' })
    maybeSingle.mockResolvedValueOnce({ data: { status: 'cancelado' } })
    expect(await signContract(ID, PNG)).toEqual({ ok: false, error: 'unavailable' })
  })

  it('returns unavailable when the update errors', async () => {
    select.mockResolvedValue({ data: null, error: { code: 'XX000' } })
    expect(await signContract(ID, PNG)).toEqual({ ok: false, error: 'unavailable' })
  })
})
