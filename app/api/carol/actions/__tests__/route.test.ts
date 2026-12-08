import { NextRequest } from 'next/server'

process.env.CRON_SECRET = 'test-secret'

const cancelAppointment = jest.fn()
const insert = jest.fn(async () => ({ error: null }))

jest.mock('@/lib/supabase/server', () => ({ createAdminClient: () => ({ from: () => ({ insert }) }) }))
jest.mock('@/lib/services/carol-services', () => ({
  CarolServices: jest.fn(() => ({ cancelAppointment: (...a: unknown[]) => cancelAppointment(...a) })),
}))
jest.mock('@/lib/services/evolutionService', () => ({ notifyAdmins: jest.fn(async () => undefined) }))
jest.mock('@/lib/logger', () => ({ logger: { error: jest.fn(), warn: jest.fn(), info: jest.fn(), debug: jest.fn() } }))

import { POST } from '../route'

const cancel = (params: Record<string, unknown>) =>
  POST(new NextRequest('http://localhost/api/carol/actions', {
    method: 'POST',
    headers: { 'content-type': 'application/json', authorization: 'Bearer test-secret' },
    body: JSON.stringify({ action: 'cancel_appointment', session_id: 's1', params }),
  }))

describe('POST /api/carol/actions: cancel_appointment', () => {
  beforeEach(() => {
    jest.clearAllMocks()
    cancelAppointment.mockResolvedValue({ status: 'cancelled' })
  })

  it.each([
    ['no client_id', { appointment_id: 'a1' }],
    ['an empty client_id', { appointment_id: 'a1', client_id: '' }],
    ['no appointment_id', { client_id: 'c1' }],
  ])('%s: 400, nothing is cancelled', async (_what, params) => {
    expect((await cancel(params)).status).toBe(400)
    expect(cancelAppointment).not.toHaveBeenCalled()
  })

  it('cancels as that client only', async () => {
    const res = await cancel({ appointment_id: 'a1', client_id: 'c1', reason: 'Customer called' })
    expect(res.status).toBe(200)
    expect(cancelAppointment).toHaveBeenCalledWith('a1', 'c1', 'Customer called')
    expect(await res.json()).toMatchObject({ success: true, result: { status: 'cancelled' } })
  })

  it('a visit that is not of that client is answered as not found, never as success', async () => {
    cancelAppointment.mockResolvedValue({ status: 'not_found' })
    const res = await cancel({ appointment_id: 'a1', client_id: 'c2' })
    expect(res.status).toBe(404)
    expect(await res.json()).toMatchObject({ success: false, result: { status: 'not_found' } })
  })

  it('a cancel that fails is answered as a failure, never as success', async () => {
    cancelAppointment.mockRejectedValue(new Error('cancelAppointment failed'))
    const res = await cancel({ appointment_id: 'a1', client_id: 'c1' })
    expect(res.status).toBe(500)
    expect(await res.json()).toMatchObject({ success: false, result: { status: 'error' } })
  })
})
