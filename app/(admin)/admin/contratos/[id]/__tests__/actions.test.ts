const requireAdmin = jest.fn()
const sendSMS = jest.fn()
const single = jest.fn()
const updSelect = jest.fn()
const updIn = jest.fn()
const updEq = jest.fn()
const update = jest.fn()
const restoreFilters = jest.fn()

jest.mock('@/lib/supabase/server', () => ({ requireAdmin: (...a: unknown[]) => requireAdmin(...a) }))
jest.mock('@/lib/twilio', () => ({ sendSMS: (...a: unknown[]) => sendSMS(...a) }))
jest.mock('next/cache', () => ({ revalidatePath: jest.fn() }))
jest.mock('@/lib/logger', () => ({ logger: { error: jest.fn(), warn: jest.fn(), info: jest.fn() } }))

import { requestContractSignature } from '../actions'

const ID = '123e4567-e89b-42d3-a456-426614174000'
const row = (status: string) => ({
  data: { id: ID, status, enviado_em: null, clientes: { nome: 'Ana Silva', telefone: '5551234567' } },
  error: null,
})

describe('requestContractSignature', () => {
  beforeEach(() => {
    jest.clearAllMocks()
    updIn.mockReturnValue({ select: updSelect })
    updEq.mockReturnValue({ in: updIn, eq: (...a: unknown[]) => ({ eq: (...b: unknown[]) => { restoreFilters(a, b); return Promise.resolve({ error: null }) } }) })
    update.mockReturnValue({ eq: updEq })
    const supabase = {
      from: () => ({ select: () => ({ eq: () => ({ single }) }), update }),
    }
    requireAdmin.mockResolvedValue({ supabase })
    sendSMS.mockResolvedValue({ success: true })
  })

  it('refuses when not admin', async () => {
    requireAdmin.mockResolvedValue(null)
    expect((await requestContractSignature(ID)).success).toBe(false)
    expect(sendSMS).not.toHaveBeenCalled()
  })

  it.each(['assinado', 'cancelado', 'expirado'])('refuses a %s contract: no SMS, no update', async (status) => {
    single.mockResolvedValue(row(status))
    expect((await requestContractSignature(ID)).success).toBe(false)
    expect(sendSMS).not.toHaveBeenCalled()
    expect(update).not.toHaveBeenCalled()
  })

  it('records the send first (conditional update), then sends the SMS', async () => {
    single.mockResolvedValue(row('pendente'))
    updSelect.mockResolvedValue({ data: [{ id: ID }], error: null })
    expect(await requestContractSignature(ID)).toEqual({ success: true })
    expect(sendSMS).toHaveBeenCalledWith('5551234567', expect.stringContaining('Hi Ana, your Chesque Premium Cleaning service agreement is ready to sign:'))
    expect(update).toHaveBeenCalledTimes(1)
    expect(update).toHaveBeenCalledWith({ status: 'enviado', enviado_em: expect.any(String) })
    expect(updEq).toHaveBeenCalledWith('id', ID)
    expect(updIn).toHaveBeenCalledWith('status', ['pendente', 'enviado'])
    expect(update.mock.invocationCallOrder[0]).toBeLessThan(sendSMS.mock.invocationCallOrder[0])
  })

  it('puts the contract back as it was when the SMS fails', async () => {
    single.mockResolvedValue(row('pendente'))
    updSelect.mockResolvedValue({ data: [{ id: ID }], error: null })
    sendSMS.mockResolvedValue({ success: false, error: 'Twilio not configured' })
    expect((await requestContractSignature(ID)).success).toBe(false)
    expect(update).toHaveBeenLastCalledWith({ status: 'pendente', enviado_em: null })
    // only its own send is undone: still 'enviado', with the very timestamp this call wrote
    const sentAt = update.mock.calls[0][0].enviado_em
    expect(restoreFilters).toHaveBeenCalledWith(['status', 'enviado'], ['enviado_em', sentAt])
  })

  it('sends no SMS when the update returns zero rows (signed in between)', async () => {
    single.mockResolvedValue(row('enviado'))
    updSelect.mockResolvedValue({ data: [], error: null })
    expect((await requestContractSignature(ID)).success).toBe(false)
    expect(sendSMS).not.toHaveBeenCalled()
  })

  it('sends no SMS when the update errors (every click used to send another one)', async () => {
    single.mockResolvedValue(row('pendente'))
    updSelect.mockResolvedValue({ data: null, error: { code: 'PGRST204' } })
    expect((await requestContractSignature(ID)).success).toBe(false)
    expect(sendSMS).not.toHaveBeenCalled()
  })
})
