import { NextRequest } from 'next/server'

const single = jest.fn()
const insert = jest.fn(() => ({ select: () => ({ single }) }))
// the newest card with the same phone: .select().eq(telefone).is(deleted_at).order().limit().maybeSingle()
const priorLead = jest.fn()
const lookupEq = jest.fn((..._a: unknown[]) => ({ is: () => ({ order: () => ({ limit: () => ({ maybeSingle: priorLead }) }) }) }))
// .update(patch).eq('id', …).select('id') answers with the rows it changed
const updateSelect = jest.fn()
const updateEq = jest.fn((..._a: unknown[]) => ({ select: updateSelect }))
const update = jest.fn<{ eq: typeof updateEq }, [Record<string, unknown>]>(() => ({ eq: updateEq }))
const adminFrom = jest.fn(() => ({ insert, update, select: () => ({ eq: lookupEq }) }))
const createClient = jest.fn()
const notifyAdmins = jest.fn()
const fireServerConversion = jest.fn()

jest.mock('@/lib/supabase/server', () => ({
  createAdminClient: () => ({ from: adminFrom }),
  createClient: (...a: unknown[]) => createClient(...a),
}))
jest.mock('@/lib/services/evolutionService', () => ({ notifyAdmins: (...a: unknown[]) => notifyAdmins(...a) }))
jest.mock('@/lib/tracking/server', () => ({ fireServerConversion: (...a: unknown[]) => fireServerConversion(...a) }))
jest.mock('@/lib/rate-limit', () => ({
  checkRateLimit: () => true,
  getClientIp: () => '1.2.3.4',
  RATE_LIMITS: { contact: {} },
}))
jest.mock('@/lib/logger', () => ({ logger: { error: jest.fn(), warn: jest.fn(), info: jest.fn() } }))

import { POST } from '../route'

const req = (fields: Record<string, unknown> = {}) =>
  new NextRequest('http://localhost/api/contact', {
    method: 'POST',
    headers: { 'content-type': 'application/json', cookie: '_fbp=fb.1.2; _fbc=fb.1.3', referer: 'http://x/y' },
    body: JSON.stringify({ nome: 'Ana Silva', telefone: '(555) 123-4567', cidade: 'Charlotte', mensagem: 'hi', ...fields }),
  })

// the card already on file for this phone, as the lookup selects it
const card = (status: string) => ({ id: 'lead-0', nome: 'Ana Silva', cidade: 'Charlotte', mensagem: 'first', status })
const STAMP = String.raw`\[Again on \d{4}-\d{2}-\d{2}, \d{2}:\d{2}`

describe('POST /api/contact', () => {
  beforeEach(() => {
    jest.clearAllMocks()
    single.mockResolvedValue({ data: { id: 'lead-1' }, error: null })
    priorLead.mockResolvedValue({ data: null, error: null })
    updateSelect.mockResolvedValue({ data: [{ id: 'lead-0' }], error: null })
    fireServerConversion.mockReturnValue({ eventId: 'e1', eventName: 'Lead' })
    notifyAdmins.mockResolvedValue(undefined)
  })

  it('saves with the service-role client and returns 200', async () => {
    const res = await POST(req())
    const body = await res.json()
    expect(res.status).toBe(200)
    expect(body).toEqual(expect.objectContaining({ success: true, id: 'lead-1', conversion: { eventId: 'e1', eventName: 'Lead' } }))
    expect(adminFrom).toHaveBeenCalledWith('contact_leads')
    expect(insert).toHaveBeenCalled()
    expect(createClient).not.toHaveBeenCalled()
    expect(fireServerConversion).toHaveBeenCalledWith(
      expect.objectContaining({
        eventName: 'Lead',
        browserContext: expect.objectContaining({ fbp: 'fb.1.2', fbc: 'fb.1.3', clientIp: '1.2.3.4' }),
      })
    )
  })

  it('notifies admins with newLead and source contact_form', async () => {
    await POST(req())
    expect(notifyAdmins).toHaveBeenCalledWith('newLead', expect.objectContaining({ source: 'contact_form' }))
  })

  it('still returns 200 when notifyAdmins and fireServerConversion throw', async () => {
    notifyAdmins.mockRejectedValue(new Error('boom'))
    fireServerConversion.mockImplementation(() => {
      throw new Error('boom')
    })
    const res = await POST(req())
    const body = await res.json()
    expect(res.status).toBe(200)
    expect(body.success).toBe(true)
    expect(body.id).toBe('lead-1')
    expect(body.conversion).toBeNull()
  })

  // One card per person, and the owner is told every time that person writes.
  it.each([
    ['novo', undefined, 'contact_form (wrote again)'],
    ['contatado', 'novo', 'contact_form (wrote again)'],
    ['retorno_futuro', 'novo', 'contact_form (wrote again)'],
    ['descartado', 'novo', 'contact_form (wrote again)'],
    ['convertido', undefined, 'contact_form (client wrote again)'],
  ])('a repeat submit on a %s card: same card, dated message, one alert', async (status, newStatus, source) => {
    priorLead.mockResolvedValue({ data: card(status), error: null })
    const res = await POST(req())
    const body = await res.json()
    expect(res.status).toBe(200)
    expect(body).toEqual(expect.objectContaining({ success: true, id: 'lead-0', conversion: null }))
    expect(lookupEq).toHaveBeenCalledWith('telefone', '5551234567') // the real normaliser
    expect(insert).not.toHaveBeenCalled()
    expect(update).toHaveBeenCalledTimes(1)
    const patch = update.mock.calls[0][0]
    expect(patch.mensagem).toMatch(new RegExp(`^first\\n${STAMP}\\] hi$`))
    // a handled card goes back among the new ones; a new card and a client's card keep their status
    expect(patch.status).toBe(newStatus)
    expect(updateEq).toHaveBeenCalledWith('id', 'lead-0')
    expect(notifyAdmins).toHaveBeenCalledTimes(1)
    expect(notifyAdmins).toHaveBeenCalledWith('newLead', { name: 'Ana Silva', phone: '5551234567', source })
    expect(fireServerConversion).not.toHaveBeenCalled()
  })

  it('a repeat submit with no message still marks the card and tells the owner', async () => {
    priorLead.mockResolvedValue({ data: card('novo'), error: null })
    await POST(req({ mensagem: '' }))
    expect(update.mock.calls[0][0].mensagem).toMatch(new RegExp(`^first\\n${STAMP}\\] \\(no message\\)$`))
    expect(notifyAdmins).toHaveBeenCalledTimes(1)
  })

  it('a repeat submit keeps a different name and city on the card', async () => {
    priorLead.mockResolvedValue({ data: { ...card('novo'), mensagem: null }, error: null })
    await POST(req({ nome: 'Ana S. Souza', cidade: 'Fort Mill' }))
    expect(update.mock.calls[0][0].mensagem).toMatch(new RegExp(`^${STAMP} · Ana S\\. Souza, Fort Mill\\] hi$`))
  })

  // Nothing typed is dropped: when the card cannot be updated the submit becomes a card of its own.
  it.each([
    ['fails', { data: null, error: { message: 'db hiccup' } }],
    ['hits no row', { data: [], error: null }],
  ])('saves a new lead when the update of the old card %s', async (_name, answer) => {
    priorLead.mockResolvedValue({ data: card('novo'), error: null })
    updateSelect.mockResolvedValue(answer)
    const res = await POST(req())
    expect(res.status).toBe(200)
    expect(insert).toHaveBeenCalledWith(expect.objectContaining({ telefone: '5551234567', mensagem: 'hi', status: 'novo' }))
    expect(notifyAdmins).toHaveBeenCalledTimes(1)
    expect(notifyAdmins).toHaveBeenCalledWith('newLead', expect.objectContaining({ source: 'contact_form' }))
  })

  it('still saves a new lead when the duplicate lookup fails', async () => {
    priorLead.mockResolvedValue({ data: null, error: { message: 'db hiccup' } })
    const res = await POST(req())
    expect(res.status).toBe(200)
    expect(insert).toHaveBeenCalled()
    expect(notifyAdmins).toHaveBeenCalled()
  })

  it('returns English error text on database failure', async () => {
    single.mockResolvedValue({ data: null, error: { message: 'db down' } })
    const res = await POST(req())
    const body = await res.json()
    expect(res.status).toBe(500)
    expect(body.error).toBe('Could not send your message. Please try again.')
  })
})
