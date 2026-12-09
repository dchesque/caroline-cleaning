// lib/ai/state-machine/__tests__/flow-new-customer.test.ts
// New customer books a visit, through the real engine and handlers. Services are mocked at the boundary;
// the model only answers what no parser can read (the name and the address).
//
//   GREETING → COLLECT_PHONE → CONFIRM_PHONE → (LOOKUP_CUSTOMER) → NEW_CUSTOMER_NAME
//     → (EXPLAIN_FIRST_VISIT) → NEW_CUSTOMER_ADDRESS → (CHECK_ZIP → CREATE_LEAD) → ASK_SERVICE_TYPE
//     → (ASK_ADDONS → ASK_DATE) → COLLECT_DATE → (CHECK_AVAILABILITY) → COLLECT_TIME
//     → (CONFIRM_SUMMARY) shows the summary — NOTHING IS WRITTEN
//     → "yes" → (CREATE_BOOKING) writes the visit and says so → DONE

import { REPLIES } from '@/lib/ai/replies'
import { fireServerConversion } from '@/lib/tracking/server'
import { notifyAdmins } from '@/lib/services/evolutionService'
import { handleAskAddons, handleBookingDone, handleCreateBooking, handleConfirmSummary } from '../handlers/booking'
import { handleCreateLead } from '../handlers/customer'
import { buildMockLlm, buildMockServices, confirmPhoneWithCode, makeContext, startConversation } from './helpers'

jest.mock('@/lib/utils', () => ({ ...jest.requireActual('@/lib/utils'), todayNY: () => '2026-12-07' })) // a Monday
jest.mock('@/lib/ai/coverage', () => ({ getServiceAreaCities: async () => ({ nc: ['Charlotte'], sc: ['Fort Mill'] }) }))
jest.mock('@/lib/services/evolutionService', () => ({ notifyAdmins: jest.fn(async () => undefined) }))
jest.mock('@/lib/tracking/server', () => ({
  fireServerConversion: jest.fn((input: { eventName: string; userData?: unknown; customData?: unknown }) => ({
    eventId: 'evt-1', eventName: input.eventName, userData: input.userData, customData: input.customData,
  })),
}))

const conversion = fireServerConversion as jest.Mock
const alert = notifyAdmins as jest.Mock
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

beforeEach(() => {
  conversion.mockClear()
  alert.mockClear()
})

describe('new customer books a visit', () => {
  it('the model conversation: nothing is written before the yes', async () => {
    const { services, llm, say, context } = setup()

    // The widget has already greeted and asked for the phone: no second introduction
    const first = await say('hi')
    expect(first).toBe(REPLIES.ask_phone_retry({}))
    expect(first).not.toMatch(/Carol|Hi\b/)
    expect(await say('704-555-1234')).toBe('Just to confirm: your number is (704) 555-1234, correct?')
    expect(await say('yes')).toBe(REPLIES.ask_name({}))
    expect(services.findCustomerByPhone).toHaveBeenCalledWith('7045551234')
    expect(await say('John Smith')).toBe(REPLIES.explain_first_visit({ name: 'John Smith' }))
    expect(await say(ADDRESS)).toBe(REPLIES.ask_service_type({})) // the service first: the date is asked once
    expect(context().state).toBe('ASK_SERVICE_TYPE')
    expect(services.checkZipCoverage).toHaveBeenCalledWith('29708')
    expect(services.createLead).toHaveBeenCalledWith(expect.objectContaining({ name: 'John Smith', phone: '7045551234', zip_code: '29708' }))
    expect(context().cliente_id).toBe('client-001')
    // The owners hear of the new lead as soon as its row exists, even if the customer stops here
    expect(alert).toHaveBeenCalledTimes(1)
    expect(alert).toHaveBeenCalledWith('newLead', expect.objectContaining({ name: 'John Smith', phone: '7045551234' }))
    alert.mockClear()
    expect(await say('regular cleaning')).toBe(REPLIES.ask_date({}))
    expect(await say('december 14')).toBe('On Monday, December 14 I have these times open: 10:00 AM, 2:00 PM, 4:00 PM. Which one works for you?')
    expect(services.getAvailableSlots).toHaveBeenCalledWith('2026-12-14', 120)

    let reply = await say('2pm')
    expect(reply).toBe(SUMMARY)
    expect(reply).toContain("Here's what I have, John:")
    expect(context().state).toBe('CONFIRM_SUMMARY')
    expect(services.createAppointment).not.toHaveBeenCalled() // the summary does not write
    expect(alert).not.toHaveBeenCalled() // and alerts nobody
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
    // The same reply that follows the yes says it is booked: no question about a confirmation nothing sends
    expect(reply).toBe("You're all set, John! Your visit is booked for Monday, December 14 at 2:00 PM. We'll text you a reminder before the visit.")
    expect(reply).not.toMatch(/confirmation|WhatsApp|SMS/i)
    expect(context()).toMatchObject({ state: 'DONE', booking_id: null, booking_confirmed: true })
    expect(alert).toHaveBeenCalledTimes(1)
    expect(alert).toHaveBeenCalledWith('newAppointment', expect.objectContaining({
      name: 'John Smith', phone: '7045551234', service: 'regular', date: '2026-12-14', time: '14:00', address: ADDRESS,
    }))

    expect(services.updateLead).not.toHaveBeenCalled() // no contact preference is asked or stored
    expect(services.cancelAppointment).not.toHaveBeenCalled()
    expect(llm.classifyIntent).not.toHaveBeenCalled() // every yes/no here was read by code
  })

  it('the answer to the date question is a date: it is not thrown away and asked again', async () => {
    const { say, context } = setup()
    await say('hi')
    await say('704-555-1234')
    await say('yes')
    await say('John Smith')
    await say(ADDRESS)
    expect(await say('a deep cleaning')).toBe(REPLIES.ask_date({}))
    expect(await say('december 14')).toContain('On Monday, December 14 I have these times open')
    expect(context()).toMatchObject({ state: 'COLLECT_TIME', service_type: 'deep', selected_date: '2026-12-14' })
  })

  // The admin form blocks the length set on the Serviços screen: the chat must search and book with the same one
  it('the length of the service is the one the owner stored: times are searched, shown and booked with it', async () => {
    const { services, say } = setup()
    services.getServiceDuration.mockImplementation(async (type: string) => (type === 'deep' ? 300 : 180))
    services.getAddons.mockResolvedValue([{ codigo: 'oven', nome: 'Inside the oven', descricao: null, minutos_adicionais: 30, preco: 30 }])
    await say('hi')
    await say('704-555-1234')
    await say('yes')
    await say('John Smith')
    await say(ADDRESS)
    await say('a deep cleaning')
    await say('no extras')
    await say('december 14')
    expect(services.getAvailableSlots).toHaveBeenLastCalledWith('2026-12-14', 300)
    expect(await say('2pm')).toContain('• Service: Deep cleaning (about 5 hours)\n')
    await say('yes')
    expect(services.createAppointment).toHaveBeenCalledWith(expect.objectContaining({ service_type: 'deep', duration: 300 }))
  })

  it('add-on minutes are added to the stored length of the service', async () => {
    const services = buildMockServices()
    const oven = { codigo: 'oven', nome: 'Inside the oven', descricao: null, minutos_adicionais: 30, preco: 30 }
    services.getServiceDuration.mockResolvedValue(300)
    services.getAddons.mockResolvedValue([oven])
    const r = await handleAskAddons('the oven', makeContext({ service_type: 'deep' }), services, buildMockLlm({ addons_selection: { selected_codigos: ['oven'] } }))
    expect(r.contextUpdates).toMatchObject({ selected_addons: [oven], duration_minutes: 330 })
  })

  // The FAQ reads the same setting out ("Monday to Friday"): Carol must not then offer times on a Saturday
  it('a weekday the settings close is refused like a Sunday, and no times are looked up for it', async () => {
    const { services, say, context } = setup()
    services.getClosedWeekdays.mockResolvedValue([0, 6])
    await say('hi')
    await say('704-555-1234')
    await say('yes')
    await say('John Smith')
    await say(ADDRESS)
    await say('regular cleaning')

    expect(await say('december 12')).toBe("We don't work on Saturdays. Could you pick another date?")
    expect(context()).toMatchObject({ state: 'COLLECT_DATE', selected_date: null })
    expect(services.getAvailableSlots).not.toHaveBeenCalled()
    expect(await say('sunday')).toBe("We don't work on Sundays. Could you pick another date?")
    expect(await say('december 14')).toContain('On Monday, December 14 I have these times open')
  })

  it('"no" at the summary: nothing created, nothing cancelled', async () => {
    const { services, say, context } = setup()
    await toSummary(say)

    expect(await say('no')).toBe(REPLIES.booking_cancelled_by_user({}))
    expect(services.createAppointment).not.toHaveBeenCalled()
    expect(services.cancelAppointment).not.toHaveBeenCalled()
    expect(context()).toMatchObject({ state: 'DETECT_INTENT', selected_date: null, selected_time: null, booking_id: null })
  })

  it.each(['no wait, make it 3pm', 'actually tuesday', 'can we move it to another day', 'change the visit to friday'])(
    'correction at the summary (%s) clears date and time and asks the date', async text => {
    const { services, say, context } = setup()
    await toSummary(say)

    expect(await say(text)).toBe(REPLIES.booking_correction({}))
    expect(context()).toMatchObject({ state: 'ASK_DATE', selected_date: null, selected_time: null, booking_id: null })
    expect(services.createAppointment).not.toHaveBeenCalled()
    expect(services.cancelAppointment).not.toHaveBeenCalled()
  })

  // "change something" is not only the date: the address goes to the address step and comes back to the summary
  it('"change the address" at the summary asks the address, keeps the date and time, and shows the summary with the new one', async () => {
    const { services, llm, say, context } = setup()
    await toSummary(say)
    const NEW_ADDRESS = '55 Oak St, Fort Mill, SC 29708'
    ;(llm.extract as jest.Mock).mockImplementation(async (kind: string) => kind === 'address' ? { address: NEW_ADDRESS, zip_code: '29708' } : null)
    // The row this chat created answers "existing" from now on, and the address is saved to it
    services.createLead.mockResolvedValue({ status: 'existing', client_id: 'client-001', client_name: 'John Smith', message: '' })
    services.updateLead.mockResolvedValue({ status: 'updated', client_id: 'client-001', updated_fields: ['endereco_completo', 'zip_code'] })

    expect(await say('change the address please')).toBe(REPLIES.summary_change_address({}))
    expect(context()).toMatchObject({
      state: 'NEW_CUSTOMER_ADDRESS', cliente_endereco: null, cliente_zip: null, selected_date: '2026-12-14', selected_time: '14:00',
    })

    expect(await say(NEW_ADDRESS)).toBe(SUMMARY.replace(ADDRESS, NEW_ADDRESS))
    expect(services.checkZipCoverage).toHaveBeenLastCalledWith('29708') // the new address passes the area check too
    expect(services.updateLead).toHaveBeenCalledWith('client-001', { endereco_completo: NEW_ADDRESS, zip_code: '29708' })
    expect(context()).toMatchObject({ state: 'CONFIRM_SUMMARY', cliente_endereco: NEW_ADDRESS })
    expect(services.createAppointment).not.toHaveBeenCalled() // still only the yes books
  })

  it.each(['change it to a deep cleaning', 'different service please'])(
    'a correction that names the service (%s) asks the service again, and with it add-ons, date and time', async text => {
    const { services, say, context } = setup()
    await toSummary(say)

    expect(await say(text)).toBe(REPLIES.ask_service_type({}))
    expect(context()).toMatchObject({ state: 'ASK_SERVICE_TYPE', selected_date: null, selected_time: null })
    expect(await say('deep')).toBe(REPLIES.ask_date({}))
    expect(context()).toMatchObject({ service_type: 'deep', duration_minutes: 180, selected_addons: [] })
    expect(services.createAppointment).not.toHaveBeenCalled()
  })

  // "cleaning" is how Carol herself calls the visit, and "same address" does not ask to change it: when the message
  // names a day, a date or a time, that is what changes
  it.each([
    'can we change the time of the cleaning?',
    'No, wrong day. I need the cleaning on Friday',
    'no, change it to the 15th, same address',
  ])('a correction about the day or the time (%s) asks the date: not the service, not the address', async text => {
    const { say, context } = setup()
    await toSummary(say)

    expect(await say(text)).toBe(REPLIES.booking_correction({}))
    expect(context()).toMatchObject({ state: 'ASK_DATE', service_type: 'regular', cliente_endereco: ADDRESS, selected_date: null, selected_time: null })
  })

  it.each(['can I change it', "that's wrong", 'change something', 'no, it is 704-555-9999'])(
    'a correction that does not say what is wrong (%s) is asked what to change, and nothing is dropped', async text => {
    const { services, say, context } = setup()
    await toSummary(say)

    expect(await say(text)).toBe(REPLIES.summary_what_change({ move: false }))
    expect(context()).toMatchObject({
      state: 'CONFIRM_SUMMARY', service_type: 'regular', cliente_endereco: ADDRESS, selected_date: '2026-12-14', selected_time: '14:00',
    })
    expect(services.createAppointment).not.toHaveBeenCalled()
  })

  it.each([
    ['the date', 'ASK_DATE', REPLIES.booking_correction({})],
    ['the time please', 'ASK_DATE', REPLIES.booking_correction({})],
    ['the address', 'NEW_CUSTOMER_ADDRESS', REPLIES.summary_change_address({})],
    ['the service', 'ASK_SERVICE_TYPE', REPLIES.ask_service_type({})],
  ])('the answer to "what would you like to change?" (%s) goes to that step', async (answer, state, reply) => {
    const { say, context } = setup()
    await toSummary(say)
    await say('change something')

    expect(await say(answer)).toBe(reply)
    expect(context().state).toBe(state)
  })

  // One of those words inside a sentence is not a request to change it
  it.each(['what time will you arrive', 'is the address right?', 'how long is the service', 'that time works for me', 'thanks, have a great day'])(
    'a sentence that only mentions the time, the day, the address or the service (%s) changes nothing: the summary again', async text => {
    const { say, context } = setup()
    await toSummary(say)

    expect(await say(text)).toBe(SUMMARY)
    expect(context()).toMatchObject({ state: 'CONFIRM_SUMMARY', selected_date: '2026-12-14', selected_time: '14:00' })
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
    expect(await say('yes')).toBe(REPLIES.done_booking({ name: 'John Smith', date: '2026-12-14', time: '16:00' }))
    expect(services.createAppointment).toHaveBeenCalledTimes(2)
    expect(services.createAppointment).toHaveBeenLastCalledWith(expect.objectContaining({ date: '2026-12-14', time: '16:00' }))
    expect(context()).toMatchObject({ state: 'DONE', booking_confirmed: true })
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

  it('conflict and the other days cannot be checked: says it had trouble, never "no open times"', async () => {
    const { services, say, context } = setup()
    await toSummary(say)
    services.createAppointment.mockResolvedValueOnce({ status: 'conflict', available_times: [] })
    services.getAvailableSlotsMultiDay.mockRejectedValue(new Error('getAvailableSlotsMultiDay failed'))

    expect(await say('yes')).toBe(REPLIES.availability_error({}))
    expect(context().state).toBe('COLLECT_DATE')
  })

  it('a second "yes" after the booking does not book again', async () => {
    const { services, say, context } = setup()
    await toSummary(say)
    await say('yes')

    expect(await say('yes')).toBe(REPLIES.goodbye({ name: 'John Smith' }))
    expect(services.createAppointment).toHaveBeenCalledTimes(1)
    expect(conversion.mock.calls.filter(([c]) => c.eventName === 'Schedule')).toHaveLength(1)
    expect(alert.mock.calls.filter(([event]) => event === 'newAppointment')).toHaveLength(1)
    expect(context().state).toBe('DONE')
  })

  it('status limit: offers a call back and books nothing', async () => {
    const { services, say, context } = setup()
    await toSummary(say)
    services.createAppointment.mockResolvedValueOnce({ status: 'limit' })

    expect(await say('yes')).toBe(REPLIES.booking_limit({}))
    expect(context()).toMatchObject({ state: 'ASK_CALLBACK_TIME', booking_id: null })
    expect(conversion).not.toHaveBeenCalledWith(expect.objectContaining({ eventName: 'Schedule' }))
    expect(alert).not.toHaveBeenCalledWith('newAppointment', expect.anything()) // no visit, no alert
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

  // A chat that was at "SMS or WhatsApp?" when the question was removed: its visit is already written
  it('a session parked at the old contact-preference question reads that it is booked, whatever it answers', async () => {
    const services = buildMockServices(makeContext({
      state: 'COLLECT_PREFERENCE', cliente_id: 'c1', cliente_nome: 'John Smith', cliente_telefone: '7045551234', cliente_endereco: ADDRESS,
      service_type: 'regular', selected_date: '2026-12-14', selected_time: '14:00', booking_id: 'appt-001', booking_confirmed: true,
    }))
    const { say, context } = startConversation(services, buildMockLlm(), 'parked-preference')

    expect(await say('whatsapp')).toBe(REPLIES.done_booking({ name: 'John Smith', date: '2026-12-14', time: '14:00' }))
    expect(context()).toMatchObject({ state: 'DONE', booking_id: null })
    expect(services.createAppointment).not.toHaveBeenCalled()
    expect(services.updateLead).not.toHaveBeenCalled()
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

  it('a name the customer did not type is not stored: the name is asked again', async () => {
    const { llm, say, context } = setup() // this model answers "John Smith" to anything
    await say('hi')
    await say('704-555-1234')
    await say('yes')
    expect(await say('why do you need it?')).toBe(REPLIES.ask_name({}))
    expect(context()).toMatchObject({ state: 'NEW_CUSTOMER_NAME', cliente_nome: null })

    // Case and accents aside, the typed name is the model's
    ;(llm.extract as jest.Mock).mockResolvedValueOnce({ name: 'Jose Garcia' })
    expect(await say('it is josé GARCÍA')).toBe(REPLIES.explain_first_visit({ name: 'Jose Garcia' }))
    expect(context().cliente_nome).toBe('Jose Garcia')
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

  it('a time the code cannot read goes to the model together with the open times of the day', async () => {
    const { llm, say, context } = setup()
    await say('hi')
    await say('704-555-1234')
    await say('yes')
    await say('John Smith')
    await say(ADDRESS)
    await say('regular cleaning')
    await say('december 14')
    ;(llm.extract as jest.Mock).mockImplementation(async (kind: string) => (kind === 'time' ? { time: '14:00' } : null))
    await say('early afternoon is best')
    expect(llm.extract).toHaveBeenCalledWith('time', 'early afternoon is best', { slots: ['10:00', '14:00', '16:00'] })
    expect(context()).toMatchObject({ state: 'CONFIRM_SUMMARY', selected_time: '14:00' })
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
    expect(r).toMatchObject({ nextState: 'DONE', response: REPLIES.done_booking({ name: 'John Smith', date: '2026-12-14', time: '14:00' }), contextUpdates: { booking_id: null } })
  })

  it('a visit that was already there (the same request again) is not a new visit: the owners are not told twice', async () => {
    const services = buildMockServices()
    services.createAppointment.mockResolvedValue({ status: 'created', appointment_id: 'appt-001', already_booked: true })
    const r = await handleCreateBooking('', booked(), services, buildMockLlm())
    expect(r).toMatchObject({ nextState: 'DONE', contextUpdates: { booking_confirmed: true } })
    expect(alert).not.toHaveBeenCalled()
  })

  it('the alert carries the name and address on file, as the service returns them', async () => {
    const services = buildMockServices()
    services.createAppointment.mockResolvedValue({
      status: 'created', appointment_id: 'appt-001',
      details: { client_name: 'John A. Smith', service: 'regular', date: '2026-12-14', time: '14:00', duration: 120, address: '9 File Rd, Fort Mill, SC 29708' },
    })
    await handleCreateBooking('', booked(), services, buildMockLlm())
    expect(alert).toHaveBeenCalledTimes(1)
    expect(alert).toHaveBeenCalledWith('newAppointment', expect.objectContaining({ name: 'John A. Smith', address: '9 File Rd, Fort Mill, SC 29708' }))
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
    expect(r).toMatchObject({ nextState: 'DONE', response: REPLIES.done_booking({ name: 'John Smith', date: '2026-12-14', time: '14:00' }) })
    expect(r.contextUpdates).toMatchObject({ booking_confirmed: true, pending_conversion: null })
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

  // The add-on codes come from the model: the customer reads which ones before the "yes" that writes them
  it('the summary names the add-ons that the yes will write', async () => {
    const selected_addons = [
      { codigo: 'oven', nome: 'Inside the oven', descricao: null, minutos_adicionais: 30, preco: 30 },
      { codigo: 'fridge', nome: 'Inside the fridge', descricao: null, minutos_adicionais: 30, preco: 25 },
    ]
    const services = buildMockServices()
    services.createAppointment.mockResolvedValue({ status: 'created', appointment_id: 'appt-001' })
    const shown = await handleConfirmSummary('', booked({ selected_addons, duration_minutes: 180 }), services, buildMockLlm())
    expect(shown.response).toContain('• Service: Regular cleaning (about 3 hours)\n• Add-ons: Inside the oven, Inside the fridge\n• Date:')

    await handleCreateBooking('', booked({ selected_addons, duration_minutes: 180 }), services, buildMockLlm())
    expect(services.createAppointment).toHaveBeenCalledWith(expect.objectContaining({ addons: selected_addons }))

    // None chosen: no empty line
    expect((await handleConfirmSummary('', booked(), services, buildMockLlm())).response).not.toContain('Add-ons')
  })

  it('the parked contact-preference step never says "booked" without a booking', async () => {
    const none = await handleBookingDone('sms', booked(), buildMockServices(), buildMockLlm())
    expect(none).toMatchObject({ nextState: 'DETECT_INTENT', response: REPLIES.anything_else({}) })
  })

  // The summary can wait for hours or days before the "yes": the date is checked again, before anything is written
  it.each([
    ['left open for days: the date has passed', '2026-12-05', REPLIES.date_in_past({})],
    ['confirmed after midnight: the date is today', '2026-12-07', REPLIES.date_same_day({})],
    ['for a weekday the settings closed meanwhile', '2026-12-12', REPLIES.date_closed({ date: '2026-12-12' })],
  ])('a summary %s: nothing is booked and Carol asks for a new date', async (_what, selected_date, reply) => {
    const services = buildMockServices()
    services.getClosedWeekdays.mockResolvedValue([0, 6])
    services.createAppointment.mockResolvedValue({ status: 'created', appointment_id: 'appt-001' })
    const r = await handleCreateBooking('', booked({ selected_date }), services, buildMockLlm())
    expect(r).toMatchObject({ nextState: 'COLLECT_DATE', response: reply })
    expect(r.contextUpdates).toMatchObject({ selected_date: null, selected_time: null, available_slots: null })
    expect(services.createAppointment).not.toHaveBeenCalled()
    expect(services.getAvailableSlotsMultiDay).not.toHaveBeenCalled()
  })

  // A chat that was at the summary when this code was deployed: the old code had already written the visit
  describe('summary with a visit already written (booking_id set)', () => {
    it.each([
      ['no', 'DETECT_INTENT', REPLIES.booking_cancelled_by_user({})],
      ['change the date', 'ASK_DATE', REPLIES.booking_correction({})],
    ])('"%s" cancels that visit and forgets it', async (text, nextState, response) => {
      const services = buildMockServices()
      services.cancelAppointment.mockResolvedValue({ status: 'cancelled' })
      const r = await handleConfirmSummary(text, booked({ booking_id: 'old-1', booking_confirmed: true }), services, buildMockLlm())
      expect(services.cancelAppointment).toHaveBeenCalledTimes(1)
      expect(services.cancelAppointment).toHaveBeenCalledWith('old-1', 'c1', 'Declined at the summary') // only as this session's client
      expect(r).toMatchObject({ nextState, response })
      expect(r.contextUpdates).toMatchObject({ booking_id: null, booking_confirmed: false, selected_date: null, selected_time: null })
    })

    it('that visit is already gone (not_found): nothing is left to cancel, so it is forgotten and "no" is not stuck on an error', async () => {
      const services = buildMockServices()
      services.cancelAppointment.mockResolvedValue({ status: 'not_found' })
      const r = await handleConfirmSummary('no', booked({ booking_id: 'old-1', booking_confirmed: true }), services, buildMockLlm())
      expect(r).toMatchObject({ nextState: 'DETECT_INTENT', response: REPLIES.booking_cancelled_by_user({}) })
      expect(r.contextUpdates).toMatchObject({ booking_id: null, booking_confirmed: false, selected_date: null, selected_time: null })
    })

    it('the cancel fails (the service throws): Carol says so and keeps the visit in the context', async () => {
      const services = buildMockServices()
      services.cancelAppointment.mockRejectedValue(new Error('network'))
      const r = await handleConfirmSummary('no', booked({ booking_id: 'old-1' }), services, buildMockLlm())
      expect(r).toMatchObject({ nextState: 'CONFIRM_SUMMARY', response: REPLIES.cancel_error({}) })
      expect(r.response).not.toBe(REPLIES.booking_cancelled_by_user({}))
      expect(r.contextUpdates ?? {}).not.toHaveProperty('booking_id')
      expect(r.contextUpdates ?? {}).not.toHaveProperty('selected_date')
    })

    it('nothing written (the normal case): nothing is cancelled', async () => {
      const services = buildMockServices()
      await handleConfirmSummary('no', booked(), services, buildMockLlm())
      expect(services.cancelAppointment).not.toHaveBeenCalled()
    })
  })

  // The id of a booking FINISHED earlier in this chat (an old chat kept it after "you're all set")
  describe('an earlier, finished booking still in the context', () => {
    const picking = () => buildMockServices(booked({
      state: 'COLLECT_TIME', booking_id: 'earlier-1', booking_confirmed: true, selected_time: null,
      available_slots: [{ time: '10:00', end_time: '12:00' }, { time: '14:00', end_time: '16:00' }],
    }))

    it.each([
      ['no', REPLIES.booking_cancelled_by_user({})],
      ['change the date', REPLIES.booking_correction({})],
    ])('a new summary forgets it: "%s" does NOT cancel the earlier visit', async (text, reply) => {
      const services = picking()
      const { say, context } = startConversation(services, buildMockLlm(), `stale-${text}`)

      expect(await say('2pm')).toContain('Should I book it?')
      expect(context()).toMatchObject({ state: 'CONFIRM_SUMMARY', booking_id: null, booking_confirmed: false })
      expect(await say(text)).toBe(reply)
      expect(services.cancelAppointment).not.toHaveBeenCalled()
    })

    it('and "yes" books the new visit instead of taking the earlier one for it', async () => {
      const services = picking()
      services.createAppointment.mockResolvedValue({ status: 'created', appointment_id: 'appt-002' })
      const { say, context } = startConversation(services, buildMockLlm(), 'stale-yes')

      await say('2pm')
      expect(await say('yes')).toBe(REPLIES.done_booking({ name: 'John Smith', date: '2026-12-14', time: '14:00' }))
      expect(services.createAppointment).toHaveBeenCalledTimes(1)
      expect(services.createAppointment).toHaveBeenCalledWith(expect.objectContaining({ time: '14:00' }))
      expect(context()).toMatchObject({ state: 'DONE', booking_id: null })
    })
  })
})

// The add-on codes come from the model ("what does the oven one include?" can come back as the oven). The summary
// shows them, so the customer must be able to refuse or change them there, in plain words.
describe('add-ons at the summary', () => {
  const oven = { codigo: 'oven', nome: 'Inside the oven', descricao: null, minutos_adicionais: 30, preco: 30 }
  const fridge = { codigo: 'fridge', nome: 'Inside the fridge', descricao: null, minutos_adicionais: 30, preco: 25 }
  const MENU = REPLIES.ask_addons({ addons: [{ name: oven.nome, description: null }, { name: fridge.nome, description: null }], service_type: 'regular' })
  const AGAIN = `${REPLIES.summary_change_addons({})}\n\n${MENU}`

  /** A chat at the summary of a regular cleaning with the oven, 2026-12-14 at 2pm. */
  function atSummary(overrides: Record<string, unknown> = {}, catalogue = [oven, fridge]) {
    const services = buildMockServices(makeContext({
      state: 'CONFIRM_SUMMARY', cliente_id: 'client-001', cliente_nome: 'John Smith', cliente_telefone: '7045551234', cliente_endereco: ADDRESS,
      service_type: 'regular', selected_addons: [oven], duration_minutes: 150, selected_date: '2026-12-14', selected_time: '14:00', ...overrides,
    }))
    services.getAddons.mockResolvedValue(catalogue)
    services.getAvailableSlots.mockResolvedValue({ date: '2026-12-14', slots: [{ time: '14:00', end_time: '16:00' }], total: 1 })
    services.createAppointment.mockResolvedValue({ status: 'created', appointment_id: 'appt-001' })
    const llm = buildMockLlm({ addons_selection: { selected_codigos: ['oven'] } }) // a model that always answers "the oven"
    return { services, llm, ...startConversation(services, llm, `addons-${Math.random()}`) }
  }

  it.each([
    'remove the oven', 'no oven', "I didn't ask for the oven", 'can you take the oven off?', "that's wrong, I don't want the oven",
    'change the add-ons', 'no add-ons', 'no extras please', 'actually add the fridge too', 'no, just the fridge',
  ])('"%s" drops the add-ons of the summary and asks them again, without the model', async text => {
    const { services, llm, say, context } = atSummary()

    expect(await say(text)).toBe(AGAIN)
    expect(context()).toMatchObject({ state: 'ASK_ADDONS', selected_addons: [], duration_minutes: 120, selected_date: null, selected_time: null })
    expect(llm.extract).not.toHaveBeenCalled()
    expect(llm.classifyIntent).not.toHaveBeenCalled()
    expect(services.createAppointment).not.toHaveBeenCalled()
  })

  it('the visit is written without the add-on the customer removed: only what the last summary showed', async () => {
    const { services, say } = atSummary()

    await say('remove the oven')
    expect(await say('skip')).toBe(REPLIES.ask_date({}))
    await say('december 14')
    expect(services.getAvailableSlots).toHaveBeenLastCalledWith('2026-12-14', 120)
    const summary = await say('2pm')
    expect(summary).toContain('• Service: Regular cleaning (about 2 hours)\n• Date:')
    expect(summary).not.toContain('Add-ons')
    await say('yes')
    expect(services.createAppointment).toHaveBeenCalledTimes(1)
    expect(services.createAppointment).toHaveBeenCalledWith(expect.objectContaining({ addons: [], duration: 120 }))
  })

  it('"what would you like to change?" offers the add-ons, and "the add-ons" opens them', async () => {
    const { say, context } = atSummary()

    expect(await say("that's wrong")).toBe('No problem. What would you like to change: the service, the add-ons, the date, the time or the address?')
    expect(context()).toMatchObject({ state: 'CONFIRM_SUMMARY', selected_addons: [oven] })
    expect(await say('the add-ons')).toBe(AGAIN)
  })

  it('a "yes" still books the add-ons the summary shows', async () => {
    const { services, say } = atSummary()
    await say('yes')
    expect(services.createAppointment).toHaveBeenCalledWith(expect.objectContaining({ addons: [oven], duration: 150 }))
  })

  // "cleaning" is in the add-on's name, and it is also how Carol calls the visit
  it('a word of the service names is not an add-on name: "the time of the cleaning" asks the date', async () => {
    const { say, context } = atSummary({}, [{ ...oven, nome: 'Oven cleaning' }])
    expect(await say('can we change the time of the cleaning?')).toBe(REPLIES.booking_correction({}))
    expect(context()).toMatchObject({ state: 'ASK_DATE', selected_addons: [oven] })
  })

  it('a move keeps the add-ons of the visit it replaces: Carol says what can change instead of repeating the summary', async () => {
    const { say, context } = atSummary({ reschedule_from_id: 'appt-9', appointments: [{ id: 'appt-9', date: '2026-12-10', time: '10:00' }] })
    expect(await say('remove the oven')).toBe(REPLIES.summary_what_change({ move: true }))
    expect(context()).toMatchObject({ state: 'CONFIRM_SUMMARY', selected_addons: [oven], selected_date: '2026-12-14' })
  })
})

describe('returning customer whose address is not on file (or is wrong)', () => {
  const NEW_ADDRESS = '9 Oak Ave, Charlotte, NC 28202'
  const customer = (address: string | null, zip: string | null) => ({
    found: true as const, client_id: 'client-777',
    customer: {
      id: 'client-777', name: 'Ann Lee', phone: '7045551234', email: null, address, zip_code: zip, city: null, state: null,
      status: 'ativo', has_pets: false, pets_details: null, notes: null, preferred_channel: null, has_completed_services: true,
    },
    upcoming_appointments: [],
  })

  function returning(address: string | null, zip: string | null) {
    const s = setup()
    s.services.findCustomerByPhone.mockResolvedValue(customer(address, zip))
    s.services.createLead.mockResolvedValue({ status: 'existing', client_id: 'client-777', client_name: 'Ann Lee', message: '' })
    s.services.updateLead.mockResolvedValue({ status: 'updated', client_id: 'client-777', updated_fields: ['endereco_completo', 'zip_code'] })
    ;(s.llm.extract as jest.Mock).mockImplementation(async (kind: string) =>
      kind === 'address' ? { address: NEW_ADDRESS, zip_code: '28202' } : null)
    ;(s.llm.classifyIntent as jest.Mock).mockResolvedValue('schedule')
    return s
  }

  it('no address on file: the one given in the chat is saved to the client, and the yes books', async () => {
    const { services, say, context } = returning(null, null)
    await say('hi')
    await say('704-555-1234')
    expect(await confirmPhoneWithCode(say)).toBe(REPLIES.greet_returning({ name: 'Ann Lee' })) // an existing account: the texted code first
    expect(await say('I would like to book a cleaning')).toBe(REPLIES.ask_service_type({}))
    await say('regular cleaning')
    await say('december 14')
    expect(await say('2pm')).toBe(REPLIES.need_address({})) // the summary cannot be shown without it
    expect(services.updateLead).not.toHaveBeenCalled()

    // Date and time are already chosen: straight to the summary, they are not asked again
    const summary = await say(NEW_ADDRESS)
    expect(summary).toContain(`• Address: ${NEW_ADDRESS}`)
    expect(summary).toContain('• Date: Monday, December 14\n• Time: 2:00 PM')
    expect(context().state).toBe('CONFIRM_SUMMARY')
    expect(services.checkZipCoverage).toHaveBeenCalledWith('28202') // saved only after the area check
    expect(services.updateLead).toHaveBeenCalledTimes(1)
    expect(services.updateLead).toHaveBeenCalledWith('client-777', { endereco_completo: NEW_ADDRESS, zip_code: '28202' })
    expect(services.createAppointment).not.toHaveBeenCalled()
    expect(await say('yes')).toBe(REPLIES.done_booking({ name: 'Ann Lee', date: '2026-12-14', time: '14:00' }))
    expect(services.createAppointment).toHaveBeenCalledTimes(1)
    expect(services.createAppointment).toHaveBeenCalledWith(expect.objectContaining({ client_id: 'client-777', date: '2026-12-14', time: '14:00' }))
    expect(services.updateLead).toHaveBeenCalledTimes(1)
    expect(context()).toMatchObject({ state: 'DONE', booking_confirmed: true })
  })

  it('a wrong address corrected at "is this still your address?" is saved too', async () => {
    const { services, say } = returning('1 Old Rd, Fort Mill, SC 29708', '29708')
    await say('hi')
    await say('704-555-1234')
    await confirmPhoneWithCode(say)
    expect(await say('I would like to book a cleaning')).toBe(REPLIES.confirm_address({ address: '1 Old Rd, Fort Mill, SC 29708' }))
    expect(await say('no')).toBe(REPLIES.ask_address_again({}))
    await say(NEW_ADDRESS)
    expect(services.updateLead).toHaveBeenCalledWith('client-777', { endereco_completo: NEW_ADDRESS, zip_code: '28202' })
  })

  it('a date and time left from an earlier booking are not a pending summary: after the new address the date is asked', async () => {
    const services = buildMockServices(makeContext({
      state: 'CONFIRM_ADDRESS', is_returning: true, phone_verified: true, cliente_id: 'client-777', cliente_nome: 'Ann Lee', cliente_telefone: '7045551234',
      cliente_endereco: '1 Old Rd, Fort Mill, SC 29708', cliente_zip: '29708', service_type: 'regular', duration_minutes: 120,
      selected_date: '2026-12-10', selected_time: '10:00', booking_id: 'earlier-1', booking_confirmed: true,
    }))
    services.checkZipCoverage.mockResolvedValue({ covered: true, area_name: 'Charlotte', additional_fee: 0 })
    services.createLead.mockResolvedValue({ status: 'existing', client_id: 'client-777', client_name: 'Ann Lee', message: '' })
    services.updateLead.mockResolvedValue({ status: 'updated', client_id: 'client-777', updated_fields: ['endereco_completo', 'zip_code'] })
    const { say, context } = startConversation(services, buildMockLlm({ address: { address: NEW_ADDRESS, zip_code: '28202' } }), 'stale-date')

    expect(await say('no')).toBe(REPLIES.ask_address_again({}))
    expect(await say(NEW_ADDRESS)).toBe(REPLIES.ask_date({}))
    expect(context()).toMatchObject({ state: 'ASK_DATE', selected_date: null, selected_time: null })
  })

  it('CREATE_LEAD with date and time chosen goes silently to the summary, and no earlier booking id goes with it', async () => {
    const services = buildMockServices()
    services.createLead.mockResolvedValue({ status: 'existing', client_id: 'client-777', client_name: 'Ann Lee', message: '' })
    services.updateLead.mockResolvedValue({ status: 'updated', client_id: 'client-777', updated_fields: ['endereco_completo', 'zip_code'] })
    const r = await handleCreateLead('', makeContext({
      cliente_id: 'client-777', cliente_nome: 'Ann Lee', cliente_telefone: '7045551234', cliente_endereco: NEW_ADDRESS, cliente_zip: '28202',
      selected_date: '2026-12-14', selected_time: '14:00', booking_id: 'earlier-1', booking_confirmed: true,
    }), services, buildMockLlm())
    expect(r).toMatchObject({ nextState: 'CONFIRM_SUMMARY', response: '', silent: true })
    expect(r.contextUpdates).toMatchObject({ cliente_id: 'client-777', booking_id: null, booking_confirmed: false })
  })

  it.each([
    ['the service says error', () => Promise.resolve({ status: 'error', client_id: 'client-777', updated_fields: [], message: 'db' })],
    ['the service throws', () => Promise.reject(new Error('network'))],
    ['no client row matched', () => Promise.resolve({ status: 'not_found', client_id: 'client-777', updated_fields: [], message: '' })],
    ['only one of the two was written', () => Promise.resolve({ status: 'updated', client_id: 'client-777', updated_fields: ['endereco_completo'] })],
  ])('the address cannot be saved (%s): it is asked again and dropped from the context, no lead event', async (_how, outcome) => {
    const services = buildMockServices()
    services.createLead.mockResolvedValue({ status: 'existing', client_id: 'client-777', client_name: 'Ann Lee', message: '' })
    ;(services.updateLead as jest.Mock).mockImplementation(outcome)
    const r = await handleCreateLead('', makeContext({
      cliente_id: 'client-777', cliente_nome: 'Ann Lee', cliente_telefone: '7045551234', cliente_endereco: NEW_ADDRESS, cliente_zip: '28202',
    }), services, buildMockLlm())
    expect(r).toMatchObject({ nextState: 'NEW_CUSTOMER_ADDRESS', response: REPLIES.need_address({}) })
    expect(r.contextUpdates).toMatchObject({ cliente_endereco: null, cliente_zip: null })
    expect(conversion).not.toHaveBeenCalled()
    expect(alert).not.toHaveBeenCalled() // a client that already existed is not a new lead
  })

  it('a brand-new client: the address went in with the lead, no second write', async () => {
    const services = buildMockServices()
    services.createLead.mockResolvedValue({ status: 'created', client_id: 'client-001', client_name: 'John Smith', message: '' })
    const r = await handleCreateLead('', makeContext({
      cliente_nome: 'John Smith', cliente_telefone: '7045551234', cliente_endereco: ADDRESS, cliente_zip: '29708',
    }), services, buildMockLlm())
    expect(services.updateLead).not.toHaveBeenCalled()
    expect(r).toMatchObject({ nextState: 'ASK_SERVICE_TYPE', response: REPLIES.ask_service_type({}), contextUpdates: { cliente_id: 'client-001' } })
  })

  it('a client whose service is already chosen is asked the date', async () => {
    const services = buildMockServices()
    services.createLead.mockResolvedValue({ status: 'created', client_id: 'client-001', client_name: 'John Smith', message: '' })
    const r = await handleCreateLead('', makeContext({
      cliente_nome: 'John Smith', cliente_telefone: '7045551234', cliente_endereco: ADDRESS, cliente_zip: '29708', service_type: 'visit',
    }), services, buildMockLlm())
    expect(r).toMatchObject({ nextState: 'ASK_DATE', response: REPLIES.ask_date({}) })
  })
})
