const select = jest.fn()
const maybeSingle = jest.fn()
const inFn = jest.fn()
const update = jest.fn()
const from = jest.fn()

jest.mock('@/lib/supabase/server', () => ({ createAdminClient: () => ({ from }) }))
jest.mock('@/lib/logger', () => ({ logger: { error: jest.fn(), warn: jest.fn(), info: jest.fn() } }))

import { signContract } from '../actions'

const ID = '123e4567-e89b-42d3-a456-426614174000'
const PNG = 'data:image/png;base64,AAAA'

describe('signContract', () => {
  beforeEach(() => {
    jest.clearAllMocks()
    // update(...).eq(...).in(...).select('id')  /  select('status').eq(...).maybeSingle()
    inFn.mockReturnValue({ select })
    update.mockReturnValue({ eq: () => ({ in: inFn }) })
    from.mockReturnValue({
      update,
      select: () => ({ eq: () => ({ maybeSingle }) }),
    })
  })

  it('rejects a non-uuid id, a non-png payload, an empty payload and an oversize payload without touching the db', async () => {
    expect(await signContract('not-a-uuid', PNG)).toEqual({ ok: false, error: 'invalid' })
    expect(await signContract(ID, 'data:text/html;base64,AAAA')).toEqual({ ok: false, error: 'invalid' })
    expect(await signContract(ID, 'data:image/png;base64,')).toEqual({ ok: false, error: 'invalid' })
    expect(await signContract(ID, 'data:image/png;base64,' + 'A'.repeat(300_000))).toEqual({ ok: false, error: 'invalid' })
    expect(from).not.toHaveBeenCalled()
  })

  it('signs when the update returns a row', async () => {
    select.mockResolvedValue({ data: [{ id: ID }], error: null })
    expect(await signContract(ID, PNG)).toEqual({ ok: true })
    expect(inFn).toHaveBeenCalledWith('status', ['pendente', 'enviado'])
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
