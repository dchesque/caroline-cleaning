import { NextRequest } from 'next/server'

process.env.CRON_SECRET = 'test-secret'

const cancelAppointment = jest.fn()
const createLead = jest.fn()
const findCustomerByPhone = jest.fn()
const updateLead = jest.fn()
const createAppointment = jest.fn()
const scheduleCallback = jest.fn()
const fireServerConversion = jest.fn()
const insert = jest.fn(async () => ({ error: null }))
// The one read of the route: the visit that was cancelled, for the owners' alert
const readVisit = jest.fn()

jest.mock('@/lib/supabase/server', () => ({
  createAdminClient: () => ({
    from: () => ({ insert, select: () => ({ eq: () => ({ maybeSingle: () => readVisit() }) }) }),
  }),
}))
jest.mock('@/lib/services/carol-services', () => ({
  CarolServices: jest.fn(() => ({
    cancelAppointment: (...a: unknown[]) => cancelAppointment(...a),
    createLead: (...a: unknown[]) => createLead(...a),
    findCustomerByPhone: (...a: unknown[]) => findCustomerByPhone(...a),
    updateLead: (...a: unknown[]) => updateLead(...a),
    createAppointment: (...a: unknown[]) => createAppointment(...a),
    scheduleCallback: (...a: unknown[]) => scheduleCallback(...a),
  })),
}))
jest.mock('@/lib/tracking/server', () => ({ fireServerConversion: (...a: unknown[]) => fireServerConversion(...a) }))
jest.mock('@/lib/services/evolutionService', () => ({ notifyAdmins: jest.fn(async () => undefined) }))
jest.mock('@/lib/logger', () => ({ logger: { error: jest.fn(), warn: jest.fn(), info: jest.fn(), debug: jest.fn() } }))

import { POST } from '../route'
import { logger } from '@/lib/logger'
import { notifyAdmins } from '@/lib/services/evolutionService'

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

// The phone arrives as n8n has it (+1, parentheses, dashes); the stored one is 10 digits.
describe('POST /api/carol/actions: lookups by phone', () => {
  const act = (action: string, params: Record<string, unknown>) =>
    POST(new NextRequest('http://localhost/api/carol/actions', {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: 'Bearer test-secret' },
      body: JSON.stringify({ action, session_id: 's1', params }),
    }))
  beforeEach(() => {
    jest.clearAllMocks()
    findCustomerByPhone.mockResolvedValue({ found: true, client_id: 'c9' })
  })

  it('update_lead finds the client through findCustomerByPhone', async () => {
    updateLead.mockResolvedValue({ status: 'updated' })
    const res = await act('update_lead', { phone: '+1 (704) 555-1234', updates: { name: 'Ana' } })
    expect(findCustomerByPhone).toHaveBeenCalledWith('7045551234')
    expect(updateLead).toHaveBeenCalledWith('c9', { name: 'Ana' })
    expect(await res.json()).toMatchObject({ result: { status: 'updated' } })
  })

  it('create_appointment finds the client through findCustomerByPhone', async () => {
    createAppointment.mockResolvedValue({ status: 'created', appointment_id: 'a1' })
    const res = await act('create_appointment', { phone: '(704) 555-1234', service_type: 'regular', date: '2026-12-20', time: '10:00' })
    expect(findCustomerByPhone).toHaveBeenCalledWith('7045551234')
    expect(createAppointment).toHaveBeenCalledWith(expect.objectContaining({ client_id: 'c9' }), 's1')
    expect(await res.json()).toMatchObject({ result: { status: 'created', appointment_id: 'a1' } })
  })

  it('a phone that is not on file is "not found", and nothing is updated', async () => {
    findCustomerByPhone.mockResolvedValue({ found: false })
    const res = await act('update_lead', { phone: '7045559999', updates: { name: 'Ana' } })
    expect(updateLead).not.toHaveBeenCalled()
    expect(await res.json()).toMatchObject({ result: { status: 'not_found' } })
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

// One alert per real event, and an alert that fails never changes what n8n is answered
describe('POST /api/carol/actions: owners\' alerts', () => {
  const act = (action: string, params: Record<string, unknown>) =>
    POST(new NextRequest('http://localhost/api/carol/actions', {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: 'Bearer test-secret' },
      body: JSON.stringify({ action, session_id: 's1', params }),
    }))
  const booking = { client_id: 'c1', service_type: 'regular', date: '2026-12-20', time: '10:00' }
  const details = { client_name: 'Jane Doe', service: 'regular', date: '2026-12-20', time: '10:00', duration: 180, address: null }
  const visit = { tipo: 'deep', data: '2026-12-20', horario_inicio: '10:00:00', clientes: { nome: 'Jane Doe', telefone: '7045559876' } }

  beforeEach(() => {
    jest.clearAllMocks()
    ;(notifyAdmins as jest.Mock).mockImplementation(async () => undefined)
    readVisit.mockResolvedValue({ data: visit, error: null })
    cancelAppointment.mockResolvedValue({ status: 'cancelled' })
    scheduleCallback.mockResolvedValue({ status: 'scheduled', callback_id: 'cb1', message: '' })
  })

  it('a visit that was created is announced once', async () => {
    createAppointment.mockResolvedValue({ status: 'created', appointment_id: 'a1', details })
    await act('create_appointment', booking)
    expect(notifyAdmins).toHaveBeenCalledTimes(1)
    expect(notifyAdmins).toHaveBeenCalledWith('newAppointment', expect.objectContaining({ name: 'Jane Doe', date: '2026-12-20', time: '10:00' }))
  })

  it('a visit the client already held is not announced again', async () => {
    createAppointment.mockResolvedValue({ status: 'created', appointment_id: 'a1', already_booked: true, details })
    const res = await act('create_appointment', booking)
    expect(await res.json()).toMatchObject({ success: true, result: { status: 'created', appointment_id: 'a1' } })
    expect(notifyAdmins).not.toHaveBeenCalled()
  })

  it('a call back that was recorded: the phone to call and when', async () => {
    const res = await act('schedule_callback', { client_id: 'c1', phone: '+1 (704) 555-9876', preferred_time: 'after 3pm' })
    expect(await res.json()).toMatchObject({ success: true, result: { status: 'scheduled' } })
    expect(notifyAdmins).toHaveBeenCalledTimes(1)
    expect(notifyAdmins).toHaveBeenCalledWith('callbackRequested', { phone: '7045559876', time: 'after 3pm' })
  })

  it('a call back that was not recorded: no alert', async () => {
    scheduleCallback.mockResolvedValue({ status: 'error', message: '' })
    await act('schedule_callback', { phone: '7045559876', preferred_time: 'after 3pm' })
    expect(notifyAdmins).not.toHaveBeenCalled()
  })

  it('a visit that was cancelled: who, which service, day and time', async () => {
    const res = await act('cancel_appointment', { appointment_id: 'a1', client_id: 'c1' })
    expect(res.status).toBe(200)
    expect(notifyAdmins).toHaveBeenCalledTimes(1)
    expect(notifyAdmins).toHaveBeenCalledWith('appointmentCancelled', {
      name: 'Jane Doe', phone: '7045559876', service: 'deep', date: '2026-12-20', time: '10:00',
    })
  })

  it.each(['not_found', 'error'])('a cancel that answers %s: no alert, nothing is read', async status => {
    if (status === 'error') cancelAppointment.mockRejectedValue(new Error('cancelAppointment failed'))
    else cancelAppointment.mockResolvedValue({ status })
    await act('cancel_appointment', { appointment_id: 'a1', client_id: 'c1' })
    expect(readVisit).not.toHaveBeenCalled()
    expect(notifyAdmins).not.toHaveBeenCalled()
  })

  it('the visit cannot be read: the cancel is still a success and the owners still hear of it', async () => {
    readVisit.mockRejectedValue(new Error('db down'))
    const res = await act('cancel_appointment', { appointment_id: 'a1', client_id: 'c1' })
    expect(await res.json()).toMatchObject({ success: true, result: { status: 'cancelled' } })
    expect(notifyAdmins).toHaveBeenCalledTimes(1)
    expect(notifyAdmins).toHaveBeenCalledWith('appointmentCancelled', {})
  })

  it.each([
    ['create_appointment', booking, 'created'],
    ['schedule_callback', { phone: '7045559876', preferred_time: 'after 3pm' }, 'scheduled'],
    ['cancel_appointment', { appointment_id: 'a1', client_id: 'c1' }, 'cancelled'],
  ])('%s: an alert that fails does not fail the action', async (action, params, status) => {
    createAppointment.mockResolvedValue({ status: 'created', appointment_id: 'a1', details })
    ;(notifyAdmins as jest.Mock).mockRejectedValue(new Error('evolution down'))
    const res = await act(action, params)
    expect(res.status).toBe(200)
    expect(await res.json()).toMatchObject({ success: true, result: { status } })
  })
})
