import { NextRequest } from 'next/server'

process.env.CRON_SECRET = 'test-secret'

const cancelAppointment = jest.fn()
const createLead = jest.fn()
const fireServerConversion = jest.fn()
const insert = jest.fn(async () => ({ error: null }))

jest.mock('@/lib/supabase/server', () => ({ createAdminClient: () => ({ from: () => ({ insert }) }) }))
jest.mock('@/lib/services/carol-services', () => ({
  CarolServices: jest.fn(() => ({
    cancelAppointment: (...a: unknown[]) => cancelAppointment(...a),
    createLead: (...a: unknown[]) => createLead(...a),
  })),
}))
jest.mock('@/lib/tracking/server', () => ({ fireServerConversion: (...a: unknown[]) => fireServerConversion(...a) }))
jest.mock('@/lib/services/evolutionService', () => ({ notifyAdmins: jest.fn(async () => undefined) }))
jest.mock('@/lib/logger', () => ({ logger: { error: jest.fn(), warn: jest.fn(), info: jest.fn(), debug: jest.fn() } }))

import { POST } from '../route'
import { logger } from '@/lib/logger'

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

describe('POST /api/carol/actions: create_lead', () => {
  const create = () =>
    POST(new NextRequest('http://localhost/api/carol/actions', {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: 'Bearer test-secret' },
      body: JSON.stringify({ action: 'create_lead', session_id: 's1', params: { name: 'John Smith', phone: '7045551234', zip_code: '29708' } }),
    }))
  beforeEach(() => jest.clearAllMocks())

  // createLead fires no event of its own: each caller fires the one Lead conversion of a lead it created
  it('a lead that was created: one Lead conversion', async () => {
    createLead.mockResolvedValue({ status: 'created', client_id: 'lead-1', client_name: 'John Smith', message: '' })
    expect((await create()).status).toBe(200)
    expect(fireServerConversion).toHaveBeenCalledTimes(1)
    expect(fireServerConversion).toHaveBeenCalledWith(expect.objectContaining({
      eventName: 'Lead', userData: expect.objectContaining({ phone: '7045551234', first_name: 'John', zip_code: '29708' }),
    }))
  })

  it.each(['existing', 'error'])('status %s: no conversion', async status => {
    createLead.mockResolvedValue({ status, client_id: null, client_name: null, message: '' })
    await create()
    expect(fireServerConversion).not.toHaveBeenCalled()
  })

  it('a tracking failure does not turn a created lead into an error', async () => {
    createLead.mockResolvedValue({ status: 'created', client_id: 'lead-1', client_name: 'John Smith', message: '' })
    fireServerConversion.mockImplementationOnce(() => { throw new Error('tracking down') })
    expect(await (await create()).json()).toMatchObject({ success: true, result: { status: 'created', client_id: 'lead-1' } })
  })

  it('a failure is logged by its error code or name, never by a message that can quote the row', async () => {
    createLead.mockRejectedValue(Object.assign(new Error('Failing row contains (John Smith, 7045551234)'), { code: '23505' }))
    expect(await (await create()).json()).toMatchObject({ result: { status: 'error' } })
    expect(logger.error).toHaveBeenCalledWith('[Create Lead] Error', { error: '23505' })
    expect(JSON.stringify((logger.error as jest.Mock).mock.calls)).not.toMatch(/John|7045551234/)
  })
})
