// lib/ai/state-machine/__tests__/flow-new-customer.test.ts
// New customer books a visit, through the real engine and handlers. Services are mocked at the boundary;
// the model only answers what no parser can read (the name and the address).
//
//   GREETING → COLLECT_PHONE → CONFIRM_PHONE → (LOOKUP_CUSTOMER) → NEW_CUSTOMER_NAME
//     → (EXPLAIN_FIRST_VISIT) → NEW_CUSTOMER_ADDRESS → (CHECK_ZIP → CREATE_LEAD) → ASK_DATE
//     → (ASK_ADDONS → ASK_DATE) → COLLECT_DATE → (CHECK_AVAILABILITY) → COLLECT_TIME
//     → (CONFIRM_SUMMARY) shows the summary — NOTHING IS WRITTEN
//     → "yes" → (CREATE_BOOKING) writes the visit → COLLECT_PREFERENCE → (UPDATE_PREFERENCE) → DONE

import { REPLIES } from '@/lib/ai/replies'
import { fireServerConversion } from '@/lib/tracking/server'
import { handleCreateBooking, handleConfirmSummary, handleUpdatePreference } from '../handlers/booking'
import { buildMockLlm, buildMockServices, makeContext, startConversation } from './helpers'

jest.mock('@/lib/utils', () => ({ ...jest.requireActual('@/lib/utils'), todayNY: () => '2026-12-07' })) // a Monday
jest.mock('@/lib/ai/coverage', () => ({ getServiceAreaCities: async () => ({ nc: ['Charlotte'], sc: ['Fort Mill'] }) }))
jest.mock('@/lib/tracking/server', () => ({
  fireServerConversion: jest.fn((input: { eventName: string; userData?: unknown; customData?: unknown }) => ({
    eventId: 'evt-1', eventName: input.eventName, userData: input.userData, customData: input.customData,
  })),
}))

const conversion = fireServerConversion as jest.Mock
const ADDRESS = '123 Main St, Fort Mill, SC 29708'
const SUMMARY =
`Here's what I have, John:
• Service: Regular cleaning (about 2 hours)
• Date: Monday, December 14
• Time: 2:00 PM
• Address: ${ADDRESS}
• Phone: (704) 555-1234
Should I book it? (yes / no / change something)`

function setup() {
  const services = buildMockServices()
  services.findCustomerByPhone.mockResolvedValue({ found: false })
  services.checkZipCoverage.mockResolvedValue({ covered: true, area_name: 'Fort Mill', additional_fee: 0 })
  services.createLead.mockResolvedValue({ status: 'created', client_id: 'client-001', client_name: 'John Smith', message: '' })
  services.updateLead.mockResolvedValue({ status: 'updated', client_id: 'client-001', updated_fields: ['canal_preferencia'] })
  services.getAvailableSlots.mockResolvedValue({
    date: '2026-12-14',
    slots: [{ time: '10:00', end_time: '12:00' }, { time: '14:00', end_time: '16:00' }, { time: '16:00', end_time: '18:00' }],
    total: 3,
  })
  services.createAppointment.mockResolvedValue({ status: 'created', appointment_id: 'appt-001' })
  const llm = buildMockLlm({ name: { name: 'John Smith' }, address: { address: ADDRESS, zip_code: '29708' } })
  return { services, llm, ...startConversation(services, llm, `new-customer-${Math.random()}`) }
}

/** New customer up to the summary for a regular cleaning on 2026-12-14 at 2pm. Returns the summary reply. */
async function toSummary(say: (message: string) => Promise<string>): Promise<string> {
  await say('hi')
  await say('704-555-1234')
  await say('yes')
  await say('John Smith')
  await say(ADDRESS)
  await say('regular cleaning')
  await say('december 14')
  return say('2pm')
}

beforeEach(() => conversion.mockClear())

describe('new customer books a visit', () => {
  it('the model conversation: nothing is written before the yes', async () => {
    const { services, llm, say, context } = setup()

    expect(await say('hi')).toBe(REPLIES.ask_phone({}))
    expect(await say('704-555-1234')).toBe('Just to confirm: your number is (704) 555-1234, correct?')
    expect(await say('yes')).toBe(REPLIES.ask_name({}))
    expect(services.findCustomerByPhone).toHaveBeenCalledWith('7045551234')
    expect(await say('John Smith')).toBe(REPLIES.explain_first_visit({ name: 'John Smith' }))
    expect(await say(ADDRESS)).toBe(REPLIES.ask_date({}))
    expect(services.checkZipCoverage).toHaveBeenCalledWith('29708')
    expect(services.createLead).toHaveBeenCalledWith(expect.objectContaining({ name: 'John Smith', phone: '7045551234', zip_code: '29708' }))
    expect(context().cliente_id).toBe('client-001')
    expect(await say('regular cleaning')).toBe(REPLIES.ask_date({}))
    expect(await say('december 14')).toBe('On Monday, December 14 I have these times open: 10:00 AM, 2:00 PM, 4:00 PM. Which one works for you?')
    expect(services.getAvailableSlots).toHaveBeenCalledWith('2026-12-14', 120)

    let reply = await say('2pm')
    expect(reply).toBe(SUMMARY)
    expect(reply).toContain("Here's what I have, John:")
    expect(context().state).toBe('CONFIRM_SUMMARY')
    expect(services.createAppointment).not.toHaveBeenCalled() // the summary does not write
    expect(conversion).not.toHaveBeenCalledWith(expect.objectContaining({ eventName: 'Schedule' }))
    conversion.mockClear() // the Lead event of CREATE_LEAD

    reply = await say('what does it include?') // not understood
    expect(services.createAppointment).not.toHaveBeenCalled()
    expect(services.cancelAppointment).not.toHaveBeenCalled()
    expect(reply).toContain('Should I book it?')
    expect(reply).toBe(SUMMARY)

    reply = await say('yep that works')
    expect(services.createAppointment).toHaveBeenCalledTimes(1)
    expect(services.createAppointment).toHaveBeenCalledWith(expect.objectContaining({
      client_id: 'client-001', date: '2026-12-14', time: '14:00', service_type: 'regular', duration: 120,
    }))
    expect(conversion).toHaveBeenCalledTimes(1)
    expect(conversion).toHaveBeenCalledWith(expect.objectContaining({
      eventName: 'Schedule', customData: expect.objectContaining({ order_id: 'appt-001' }),
    }))
    expect(reply).toBe(REPLIES.ask_preference({}))
    expect(context()).toMatchObject({ state: 'COLLECT_PREFERENCE', booking_id: 'appt-001' })

    reply = await say('whatsapp')
    expect(reply).toBe("You're all set, John! Your cleaning is booked for Monday, December 14 at 2:00 PM. We'll send you a reminder before the visit.")
    expect(services.updateLead).toHaveBeenCalledWith('client-001', { canal_preferencia: 'whatsapp' })
    expect(services.updateAppointmentPreference).toHaveBeenCalledWith('appt-001', 'whatsapp')
    expect(context().state).toBe('DONE')
    expect(services.createAppointment).toHaveBeenCalledTimes(1)
    expect(conversion).toHaveBeenCalledTimes(1)
    expect(services.cancelAppointment).not.toHaveBeenCalled()
    expect(llm.classifyIntent).not.toHaveBeenCalled() // every yes/no here was read by code
  })

  it('"no" at the summary: nothing created, nothing cancelled', async () => {
    const { services, say, context } = setup()
    await toSummary(say)

    expect(await say('no')).toBe(REPLIES.booking_cancelled_by_user({}))
    expect(services.createAppointment).not.toHaveBeenCalled()
    expect(services.cancelAppointment).not.toHaveBeenCalled()
    expect(context()).toMatchObject({ state: 'DETECT_INTENT', selected_date: null, selected_time: null, booking_id: null })
  })

  it.each(['no wait, make it 3pm', 'actually tuesday'])('correction at the summary (%s) clears date and time and asks the date', async text => {
    const { services, say, context } = setup()
    await toSummary(say)

    expect(await say(text)).toBe(REPLIES.booking_correction({}))
    expect(context()).toMatchObject({ state: 'ASK_DATE', selected_date: null, selected_time: null, booking_id: null })
    expect(services.createAppointment).not.toHaveBeenCalled()
    expect(services.cancelAppointment).not.toHaveBeenCalled()
  })

  it('a summary that is not understood never writes; the third time Carol offers a call back', async () => {
    const { services, say, context } = setup()
    await toSummary(say)

    expect(await say('hmm')).toBe(SUMMARY)
    expect(await say('how long does it take')).toBe(SUMMARY)
    expect(await say('maybe')).toBe(REPLIES.callback_offer({}))
    expect(context().state).toBe('ASK_CALLBACK_TIME')
    expect(services.createAppointment).not.toHaveBeenCalled()
    expect(services.cancelAppointment).not.toHaveBeenCalled()
    expect(conversion).not.toHaveBeenCalledWith(expect.objectContaining({ eventName: 'Schedule' }))
  })

  it('conflict on the yes: says which times are open, books nothing, then books the new time', async () => {
    const { services, say, context } = setup()
    await toSummary(say)
    services.createAppointment.mockResolvedValueOnce({ status: 'conflict', available_times: ['10:00', '16:00'] })

    expect(await say('yes')).toBe('2:00 PM is not open that day. I can do 10:00 AM or 4:00 PM. Which one works?')
    expect(context()).toMatchObject({ state: 'COLLECT_TIME', booking_id: null, selected_time: null })
    expect(context().available_slots).toEqual([{ time: '10:00', end_time: '12:00' }, { time: '16:00', end_time: '18:00' }])
    expect(conversion).not.toHaveBeenCalledWith(expect.objectContaining({ eventName: 'Schedule' }))

    expect(await say('4pm')).toContain('• Time: 4:00 PM')
    expect(services.createAppointment).toHaveBeenCalledTimes(1)
    expect(await say('yes')).toBe(REPLIES.ask_preference({}))
    expect(services.createAppointment).toHaveBeenCalledTimes(2)
    expect(services.createAppointment).toHaveBeenLastCalledWith(expect.objectContaining({ date: '2026-12-14', time: '16:00' }))
    expect(context().booking_id).toBe('appt-001')
  })

  it('conflict with nothing left that day: offers other days', async () => {
    const { services, say, context } = setup()
    await toSummary(say)
    services.createAppointment.mockResolvedValueOnce({ status: 'conflict', available_times: [] })
    services.getAvailableSlotsMultiDay.mockResolvedValue({
      days: [{ date: '2026-12-15', day_name: 'terça-feira', day_name_en: 'Tuesday', slots: [{ time: '09:00', end_time: '11:00' }] }],
      duration_requested: 120, total_available: 1,
    })

    expect(await say('yes')).toBe(REPLIES.no_slots_alternatives({ date: '2026-12-14', alternatives: [{ date: '2026-12-15', slots: ['09:00'] }] }))
    expect(context()).toMatchObject({ state: 'COLLECT_DATE', booking_id: null, selected_time: null })
  })

  it('a second "yes" after the booking does not book again', async () => {
    const { services, say, context } = setup()
    await toSummary(say)
    await say('yes')

    expect(await say('yes')).toBe(REPLIES.ask_preference_again({}))
    expect(services.createAppointment).toHaveBeenCalledTimes(1)
    expect(conversion.mock.calls.filter(([c]) => c.eventName === 'Schedule')).toHaveLength(1)
    expect(context()).toMatchObject({ state: 'COLLECT_PREFERENCE', booking_id: 'appt-001' })
  })

  it('status limit: offers a call back and books nothing', async () => {
    const { services, say, context } = setup()
    await toSummary(say)
    services.createAppointment.mockResolvedValueOnce({ status: 'limit' })

    expect(await say('yes')).toBe(REPLIES.booking_limit({}))
    expect(context()).toMatchObject({ state: 'ASK_CALLBACK_TIME', booking_id: null })
    expect(conversion).not.toHaveBeenCalledWith(expect.objectContaining({ eventName: 'Schedule' }))
    expect(await say('yes please')).toBe(REPLIES.ask_callback_time({}))
  })

  it('status error: says so, clears the date, creates nothing', async () => {
    const { services, say, context } = setup()
    await toSummary(say)
    services.createAppointment.mockResolvedValueOnce({ status: 'error' })

    expect(await say('yes')).toBe(REPLIES.booking_error({}))
    expect(context()).toMatchObject({ state: 'ASK_DATE', booking_id: null, selected_date: null, selected_time: null })
    expect(conversion).not.toHaveBeenCalledWith(expect.objectContaining({ eventName: 'Schedule' }))
  })

  it('the third missed preference still ends with the booked confirmation', async () => {
    const { services, say, context } = setup()
    await toSummary(say)
    await say('yes')

    expect(await say('hmm')).toBe(REPLIES.ask_preference_again({}))
    expect(await say('not sure')).toBe(REPLIES.ask_preference_again({}))
    expect(await say('whatever')).toBe(REPLIES.done_booking({ name: 'John Smith', date: '2026-12-14', time: '14:00' }))
    expect(context().state).toBe('DONE')
    expect(services.updateLead).not.toHaveBeenCalled() // no preference was given
    expect(services.updateAppointmentPreference).not.toHaveBeenCalled()
    expect(services.createAppointment).toHaveBeenCalledTimes(1)
  })

  it('the customer IP goes with the booking (for the per-IP limit)', async () => {
    const services = buildMockServices(makeContext({
      state: 'CONFIRM_SUMMARY', cliente_id: 'c1', cliente_nome: 'John Smith', cliente_telefone: '7045551234',
      cliente_endereco: ADDRESS, service_type: 'regular', duration_minutes: 120, selected_date: '2026-12-14', selected_time: '14:00',
    }))
    services.createAppointment.mockResolvedValue({ status: 'created', appointment_id: 'appt-001' })
    const { say } = startConversation(services, buildMockLlm(), 'ip-session')

    await say('yes', '203.0.113.7')
    expect(services.createAppointment).toHaveBeenCalledWith(expect.objectContaining({ client_ip: '203.0.113.7' }))
  })

  it('a wrong phone is asked again', async () => {
    const { say, context } = setup()
    await say('hi')

    expect(await say('not a phone number')).toBe(REPLIES.ask_phone_retry({}))
    expect(context().state).toBe('COLLECT_PHONE')
  })

  it('a ZIP outside the service area ends the conversation without a visit', async () => {
    const { services, say, context } = setup()
    services.checkZipCoverage.mockResolvedValue({ covered: false, area_name: null, additional_fee: 0 })
    await say('hi')
    await say('704-555-1234')
    await say('yes')
    await say('John Smith')

    expect(await say(ADDRESS)).toBe(REPLIES.zip_not_covered({ name: 'John Smith', cities: ['Charlotte NC', 'Fort Mill SC'] }))
    expect(context().state).toBe('DONE')
    expect(services.createAppointment).not.toHaveBeenCalled()
  })

  it('a time that is not open is asked again, with the open times', async () => {
    const { services, say, context } = setup()
    await say('hi')
    await say('704-555-1234')
    await say('yes')
    await say('John Smith')
    await say(ADDRESS)
    await say('regular cleaning')
    await say('december 14')

    expect(await say('8am')).toBe('8:00 AM is not open that day. I can do 10:00 AM, 2:00 PM, or 4:00 PM. Which one works?')
    expect(context().state).toBe('COLLECT_TIME')
    expect(services.createAppointment).not.toHaveBeenCalled()
  })
})

describe('booking handlers: guards', () => {
  const booked = (o: Record<string, unknown> = {}) => makeContext({
    cliente_id: 'c1', cliente_nome: 'John Smith', cliente_telefone: '7045551234', cliente_endereco: ADDRESS,
    service_type: 'regular', duration_minutes: 120, selected_date: '2026-12-14', selected_time: '14:00', ...o,
  })

  it('CREATE_BOOKING with a booking already made never creates a second one', async () => {
    const services = buildMockServices()
    const r = await handleCreateBooking('', booked({ booking_id: 'appt-001' }), services, buildMockLlm())
    expect(services.createAppointment).not.toHaveBeenCalled()
    expect(conversion).not.toHaveBeenCalled()
    expect(r).toMatchObject({ nextState: 'COLLECT_PREFERENCE', response: REPLIES.ask_preference({}) })
  })

  it('CREATE_BOOKING reached by a new message (the last try failed) shows the summary again instead of booking', async () => {
    const services = buildMockServices()
    const r = await handleCreateBooking('no, forget it', booked(), services, buildMockLlm())
    expect(services.createAppointment).not.toHaveBeenCalled()
    expect(r).toMatchObject({ nextState: 'CONFIRM_SUMMARY', silent: true })
  })

  it('a tracking failure does not fail the booking', async () => {
    const services = buildMockServices()
    services.createAppointment.mockResolvedValue({ status: 'created', appointment_id: 'appt-001' })
    conversion.mockImplementationOnce(() => { throw new Error('tracking down') })
    const r = await handleCreateBooking('', booked(), services, buildMockLlm())
    expect(r).toMatchObject({ nextState: 'COLLECT_PREFERENCE', response: REPLIES.ask_preference({}) })
    expect(r.contextUpdates).toMatchObject({ booking_id: 'appt-001', pending_conversion: null })
  })

  it('missing_address from the service goes to the address step with its question', async () => {
    const services = buildMockServices()
    services.createAppointment.mockResolvedValue({ status: 'missing_address' })
    const r = await handleCreateBooking('', booked(), services, buildMockLlm())
    expect(r).toMatchObject({ nextState: 'NEW_CUSTOMER_ADDRESS', response: REPLIES.need_address({}) })
    expect(r.contextUpdates?.booking_id).toBeUndefined()
  })

  it.each([
    [{ cliente_endereco: null }, { nextState: 'NEW_CUSTOMER_ADDRESS', response: REPLIES.need_address({}) }],
    [{ selected_date: null }, { nextState: 'ASK_DATE', silent: true }],
    [{ selected_time: null }, { nextState: 'COLLECT_TIME', silent: true }],
    [{ cliente_id: null }, { nextState: 'COLLECT_PHONE', response: REPLIES.no_client_id({}) }],
  ])('summary data missing %j goes back to the step that collects it, never booking_error', async (missing, expected) => {
    for (const message of ['', 'yes']) {
      const services = buildMockServices()
      const r = await handleConfirmSummary(message, booked(missing), services, buildMockLlm())
      expect(r).toMatchObject(expected)
      expect(r.response).not.toBe(REPLIES.booking_error({}))
      expect(services.createAppointment).not.toHaveBeenCalled()
    }
  })

  it('UPDATE_PREFERENCE: booking_error only when the booking that should exist does not', async () => {
    const services = buildMockServices()
    const none = await handleUpdatePreference('', booked({ canal_preferencia: 'sms' }), services, buildMockLlm())
    expect(none).toMatchObject({ nextState: 'ASK_DATE', response: REPLIES.booking_error({}) })
    expect(services.updateAppointmentPreference).not.toHaveBeenCalled()

    const done = await handleUpdatePreference('', booked({ booking_id: 'appt-001', canal_preferencia: 'sms' }), services, buildMockLlm())
    expect(done).toMatchObject({ nextState: 'DONE', response: REPLIES.done_booking({ name: 'John Smith', date: '2026-12-14', time: '14:00' }) })
    expect(services.updateAppointmentPreference).toHaveBeenCalledWith('appt-001', 'sms')
  })
})
