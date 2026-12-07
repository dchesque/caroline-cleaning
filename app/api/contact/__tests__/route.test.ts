import { NextRequest } from 'next/server'

const single = jest.fn()
const insert = jest.fn(() => ({ select: () => ({ single }) }))
const adminFrom = jest.fn(() => ({ insert }))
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

const req = () =>
  new NextRequest('http://localhost/api/contact', {
    method: 'POST',
    headers: { 'content-type': 'application/json', cookie: '_fbp=fb.1.2; _fbc=fb.1.3', referer: 'http://x/y' },
    body: JSON.stringify({ nome: 'Ana Silva', telefone: '(555) 123-4567', cidade: 'Charlotte', mensagem: 'hi' }),
  })

describe('POST /api/contact', () => {
  beforeEach(() => {
    jest.clearAllMocks()
    single.mockResolvedValue({ data: { id: 'lead-1' }, error: null })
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

  it('returns English error text on database failure', async () => {
    single.mockResolvedValue({ data: null, error: { message: 'db down' } })
    const res = await POST(req())
    const body = await res.json()
    expect(res.status).toBe(500)
    expect(body.error).toBe('Could not send your message. Please try again.')
  })
})
