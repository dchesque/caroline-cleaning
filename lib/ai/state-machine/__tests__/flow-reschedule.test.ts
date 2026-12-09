// lib/ai/state-machine/__tests__/flow-reschedule.test.ts
// A returning customer moves a visit, through the real engine and handlers. Services are mocked at the boundary.
//
//   DETECT_INTENT → (SHOW_APPOINTMENTS) the list → SELECT_APPOINTMENT → (CONFIRM_RESCHEDULE) the question
//     → "yes" → remembers the old visit, CANCELS NOTHING → ASK_DATE → … → CONFIRM_SUMMARY
//     → "yes" → (CREATE_BOOKING) writes the new visit, and only then cancels the old one, and says so → DONE

import { REPLIES } from '@/lib/ai/replies'
import { logger } from '@/lib/logger'
import { notifyAdmins } from '@/lib/services/evolutionService'
import { handleCreateBooking } from '../handlers/booking'
import { buildMockLlm, buildMockServices, makeContext, startConversation } from './helpers'
import type { SessionContext } from '../types'

jest.mock('@/lib/utils', () => ({ ...jest.requireActual('@/lib/utils'), todayNY: () => '2026-12-07' })) // a Monday
jest.mock('@/lib/logger', () => ({ logger: { debug: jest.fn(), info: jest.fn(), warn: jest.fn(), error: jest.fn() } }))
jest.mock('@/lib/services/evolutionService', () => ({ notifyAdmins: jest.fn(async () => undefined) }))
jest.mock('@/lib/tracking/server', () => ({
  fireServerConversion: jest.fn((input: { eventName: string; userData?: unknown; customData?: unknown }) => ({
    eventId: 'evt-1', eventName: input.eventName, userData: input.userData, customData: input.customData,
  })),
}))

const ADDRESS = '456 Oak Ave, Fort Mill, SC 29708'
const VISITS = [
  { id: 'appt-1', service_type: 'regular', date: '2026-12-14', time: '14:00', status: 'agendado', value: 150 },
  { id: 'appt-2', service_type: 'deep', date: '2026-12-21', time: '09:00', status: 'confirmado', value: 250 },
]
const LIST =
`Here are your upcoming visits:
1. Monday, December 14 at 2:00 PM — Regular cleaning
2. Monday, December 21 at 9:00 AM — Deep cleaning
Which one? (reply with the number)`
const MOVED = 'Done — I moved your visit from Monday, December 14 at 2:00 PM to Wednesday, December 16 at 10:00 AM.'
const NEW_VISIT = { date: '2026-12-16', time: '10:00' }
const BOOKED = REPLIES.done_booking({ name: 'Jane Doe', ...NEW_VISIT })

const customer = (o: Partial<SessionContext> = {}) => makeContext({
  state: 'DETECT_INTENT', is_returning: true, phone_verified: true, cliente_id: 'client-001', cliente_nome: 'Jane Doe', cliente_telefone: '7045559876',
  cliente_endereco: ADDRESS, cliente_zip: '29708', ...o,
})

function setup(o: Partial<SessionContext> = {}) {
  const services = buildMockServices(customer(o))
  services.getClientHistory.mockResolvedValue({
    client_id: 'client-001', appointments: VISITS, total_appointments: 2, total_spent: 0, is_returning: true,
  })
  services.getAvailableSlots.mockResolvedValue({
    date: '2026-12-16', slots: [{ time: '10:00', end_time: '12:00' }, { time: '14:00', end_time: '16:00' }], total: 2,
  })
  services.createAppointment.mockResolvedValue({ status: 'created', appointment_id: 'appt-new' })
  services.cancelAppointment.mockResolvedValue({ status: 'cancelled' })
  const llm = buildMockLlm()
  llm.classifyIntent.mockResolvedValue('reschedule')
  return { services, llm, ...startConversation(services, llm, `reschedule-${Math.random()}`) }
}

/** Up to the summary of the new visit (December 16, 10 AM) that replaces the first one of the list. */
async function toSummary(say: (message: string) => Promise<string>): Promise<string> {
  await say('I need to reschedule')
  await say('1')
  await say('yes')
  await say('december 16')
  return say('10am')
}

beforeEach(() => {
  ;(logger.error as jest.Mock).mockClear()
  ;(notifyAdmins as jest.Mock).mockClear()
})

describe('returning customer reschedules a visit', () => {
  it('keeps the old visit until the new one exists', async () => {
    const { services, say, context } = setup()

    expect(await say('I need to reschedule')).toBe(LIST)
    expect(await say('1')).toBe("Just to confirm: you'd like to reschedule your visit on Monday, December 14 at 2:00 PM? (yes / no)")
    expect(await say('yes')).toBe(REPLIES.reschedule_pick_date({}))
    expect(context()).toMatchObject({ state: 'ASK_DATE', reschedule_from_id: 'appt-1', service_type: 'regular' })
    expect(services.cancelAppointment).not.toHaveBeenCalled() // the yes cancels nothing

    expect(await say('december 16')).toBe('On Wednesday, December 16 I have these times open: 10:00 AM, 2:00 PM. Which one works for you?')
    expect(await say('10am')).toContain('• Date: Wednesday, December 16\n• Time: 10:00 AM')
    expect(context()).toMatchObject({ state: 'CONFIRM_SUMMARY', reschedule_from_id: 'appt-1' })
    expect(services.createAppointment).not.toHaveBeenCalled()
    expect(services.cancelAppointment).not.toHaveBeenCalled()

    expect(await say('yes')).toBe(`${MOVED}\n\n${BOOKED}`)
    expect(services.createAppointment).toHaveBeenCalledTimes(1)
    // The old visit is named so it does not count against the limit of 3 future visits
    expect(services.createAppointment).toHaveBeenCalledWith(expect.objectContaining({
      client_id: 'client-001', ...NEW_VISIT, service_type: 'regular', reschedule_from_id: 'appt-1',
    }))
    expect(services.cancelAppointment).toHaveBeenCalledTimes(1)
    expect(services.cancelAppointment).toHaveBeenCalledWith('appt-1', 'client-001', 'Rescheduled via chat')
    expect(services.createAppointment.mock.invocationCallOrder[0]).toBeLessThan(services.cancelAppointment.mock.invocationCallOrder[0])
    expect(context()).toMatchObject({ state: 'DONE', booking_id: null, reschedule_from_id: null })
    expect(logger.error).not.toHaveBeenCalled()
    // One alert for the move (not "new visit" plus "cancelled"), with the old and the new day and time
    expect(notifyAdmins).toHaveBeenCalledTimes(1)
    expect(notifyAdmins).toHaveBeenCalledWith('appointmentRescheduled', expect.objectContaining({
      name: 'Jane Doe', phone: '7045559876', service: 'regular', old_date: '2026-12-14', old_time: '14:00', ...NEW_VISIT,
    }))
  })

  it('the moved visit keeps its length and its add-ons: times are searched and the visit is written with them', async () => {
    // A session that booked something else before: none of it may leak into the move
    const { services, say, context } = setup({ duration_minutes: 60, selected_addons: [{ codigo: 'fridge', nome: 'Inside the fridge', descricao: null, minutos_adicionais: 30, preco: 25 }] })
    const addons = [{ codigo: 'oven', nome: 'Inside the oven', descricao: null, minutos_adicionais: 30, preco: 30 }]
    services.getClientHistory.mockResolvedValue({
      client_id: 'client-001', total_appointments: 2, total_spent: 0, is_returning: true,
      appointments: [VISITS[0], { ...VISITS[1], duration_minutes: 300, addons }],
    })

    await say('I need to reschedule')
    await say('2')
    await say('yes')
    expect(context()).toMatchObject({ reschedule_from_id: 'appt-2', service_type: 'deep', duration_minutes: 300, selected_addons: addons })
    await say('december 16')
    expect(services.getAvailableSlots).toHaveBeenCalledWith('2026-12-16', 300)
    await say('10am')
    await say('yes')
    expect(services.createAppointment).toHaveBeenCalledWith(expect.objectContaining({
      ...NEW_VISIT, service_type: 'deep', duration: 300, addons, reschedule_from_id: 'appt-2',
    }))
  })

  it('a visit with no length on the list is moved with the length of its service, not with one left in the session', async () => {
    const { services, say } = setup({ duration_minutes: 60, selected_addons: [{ codigo: 'fridge', nome: 'Inside the fridge', descricao: null, minutos_adicionais: 30, preco: 25 }] })
    await toSummary(say)
    await say('yes')
    expect(services.createAppointment).toHaveBeenCalledWith(expect.objectContaining({ service_type: 'regular', duration: 120, addons: [] }))
  })

  it('keeps the old visit when the customer gives up', async () => {
    const { services, say, context } = setup()
    await toSummary(say)

    // She says the visit stays, and which one: "I won't book it" alone says nothing about the old visit
    expect(await say('no')).toBe("Okay, I've kept your visit on Monday, December 14 at 2:00 PM as it is. Is there anything else I can help with?")
    // The move is over here: whatever the customer asks next is not taken for it
    expect(context()).toMatchObject({ state: 'DETECT_INTENT', reschedule_from_id: null, selected_date: null, selected_time: null })
    expect(services.createAppointment).not.toHaveBeenCalled()
    expect(services.cancelAppointment).not.toHaveBeenCalled()
  })

  it('a correction at the summary is still the same move: the old visit stays remembered', async () => {
    const { services, say, context } = setup()
    await toSummary(say)

    expect(await say('change the date')).toBe(REPLIES.booking_correction({}))
    expect(context()).toMatchObject({ state: 'ASK_DATE', reschedule_from_id: 'appt-1' })
    expect(services.cancelAppointment).not.toHaveBeenCalled()
  })

  it('a correction that does not say what is wrong is asked what to change: a move offers no new service', async () => {
    const { say, context } = setup()
    await toSummary(say)

    expect(await say('can I change it')).toBe('No problem. What would you like to change: the date, the time or the address?')
    expect(context()).toMatchObject({ state: 'CONFIRM_SUMMARY', reschedule_from_id: 'appt-1', selected_date: '2026-12-16', selected_time: '10:00' })
  })

  it.each([
    ['is taken meanwhile', { status: 'conflict' as const, available_times: ['14:00'] }],
    ['cannot be booked', { status: 'error' as const }],
    ['is over the limit', { status: 'limit' as const }],
  ])('keeps the old visit when the new one %s', async (_why, outcome) => {
    const { services, say } = setup()
    await toSummary(say)
    services.createAppointment.mockResolvedValueOnce(outcome)

    await say('yes')
    expect(services.cancelAppointment).not.toHaveBeenCalled()
  })

  it('"no" at "reschedule this visit?" keeps it and remembers nothing', async () => {
    const { services, say, context } = setup()
    await say('I need to reschedule')
    await say('1')

    expect(await say('no')).toBe(REPLIES.reschedule_aborted({}))
    expect(context()).toMatchObject({ state: 'DETECT_INTENT', reschedule_from_id: null })
    expect(services.cancelAppointment).not.toHaveBeenCalled()
  })

  it('a reschedule started and abandoned: an ordinary booking afterwards cancels nothing', async () => {
    const { services, llm, say, context } = setup()
    await toSummary(say)
    await say('no')

    llm.classifyIntent.mockResolvedValue('schedule')
    expect(await say('I want to book another cleaning')).toBe(REPLIES.confirm_address({ address: ADDRESS }))
    expect(context().reschedule_from_id).toBeNull()
    await say('yes')
    await say('regular cleaning')
    await say('december 16')
    await say('10am')
    expect(await say('yes')).toBe(BOOKED) // a plain booking: nothing "moved"
    expect(services.createAppointment).toHaveBeenCalledTimes(1)
    expect(services.createAppointment.mock.calls[0][0].reschedule_from_id ?? null).toBeNull()
    expect(context().state).toBe('DONE')
    expect(services.cancelAppointment).not.toHaveBeenCalled()
  })

  it.each(['cancel', 'reschedule', 'faq', 'callback'])('a new "%s" request forgets the abandoned reschedule', async intent => {
    const { services, llm, say, context } = setup()
    services.getBusinessInfo.mockResolvedValue({ name: '', phone: '', email: '', hours: '', cities: [], faq: [] })
    await toSummary(say)
    await say('no')

    llm.classifyIntent.mockResolvedValue(intent)
    await say('something else please')
    expect(context().reschedule_from_id).toBeNull()
    expect(services.cancelAppointment).not.toHaveBeenCalled()
  })

  it('a fresh reschedule of another visit replaces the abandoned one: only that visit is cancelled', async () => {
    const { services, say } = setup()
    await toSummary(say)
    await say('no')

    await say('I need to reschedule')
    await say('2')
    await say('yes')
    await say('december 16')
    await say('10am')
    await say('yes')
    expect(services.cancelAppointment).toHaveBeenCalledTimes(1)
    expect(services.cancelAppointment).toHaveBeenCalledWith('appt-2', 'client-001', 'Rescheduled via chat')
  })

  it.each([
    ['answers not_found', () => Promise.resolve({ status: 'not_found' as const }), 'not_found'],
    ['fails', () => Promise.reject(new Error('cancelAppointment failed')), 'error'],
  ])('the new visit is booked but cancelling the old one %s: the new one stays and Carol says the truth', async (_how, outcome, status) => {
    const { services, say, context } = setup()
    services.cancelAppointment.mockImplementation(outcome)
    await toSummary(say)

    const reply = await say('yes')
    expect(reply).toBe(
      "Your new visit is booked for Wednesday, December 16 at 10:00 AM. I couldn't remove your earlier visit, so our team will take care of that.\n\n" +
      BOOKED)
    expect(reply).not.toContain('moved')
    expect(services.createAppointment).toHaveBeenCalledTimes(1)
    expect(services.cancelAppointment).toHaveBeenCalledTimes(1) // tried once: the id is not kept for a second try
    expect(context()).toMatchObject({ state: 'DONE', booking_id: null, reschedule_from_id: null })
    // One line, with the two ids and the status only
    expect(logger.error).toHaveBeenCalledTimes(1)
    expect((logger.error as jest.Mock).mock.calls[0][1]).toEqual({ appointmentId: 'appt-new', rescheduleFromId: 'appt-1', status })
    // "our team will take care of that": the team is told, with the two ids and nothing else
    expect(notifyAdmins).toHaveBeenCalledWith('rescheduleOldVisitKept', { new_id: 'appt-new', old_id: 'appt-1' })
    // and the new visit is a new visit in the schedule: it is not announced as a move
    expect(notifyAdmins).toHaveBeenCalledWith('newAppointment', expect.objectContaining(NEW_VISIT))
    expect(notifyAdmins).toHaveBeenCalledTimes(2)
  })

  it('ignores an appointment id that is not in the session list', async () => {
    const { services, say, context } = setup({ state: 'CONFIRM_RESCHEDULE', target_appointment_id: 'not-mine', appointments: VISITS })

    // Not an odd extra turn: the list comes back in the same reply
    expect(await say('yes')).toBe(LIST)
    expect(context()).toMatchObject({ state: 'SELECT_APPOINTMENT', target_appointment_id: null, reschedule_from_id: null })
    expect(services.cancelAppointment).not.toHaveBeenCalled()
  })
})

describe('CREATE_BOOKING on a reschedule: guards', () => {
  const atYes = (o: Partial<SessionContext> = {}) => customer({
    service_type: 'regular', duration_minutes: 120, selected_date: NEW_VISIT.date, selected_time: NEW_VISIT.time,
    appointments: VISITS, reschedule_from_id: 'appt-1', ...o,
  })

  it('an old visit id that is not in the session list is never cancelled, and Carol does not say it moved', async () => {
    const services = buildMockServices()
    services.createAppointment.mockResolvedValue({ status: 'created', appointment_id: 'appt-new' })
    const r = await handleCreateBooking('', atYes({ reschedule_from_id: 'not-mine' }), services, buildMockLlm())

    expect(services.cancelAppointment).not.toHaveBeenCalled()
    expect(r.response).toBe(`${REPLIES.reschedule_old_kept(NEW_VISIT)}\n\n${BOOKED}`)
    expect(r.contextUpdates).toMatchObject({ booking_id: null, reschedule_from_id: null })
    expect(notifyAdmins).toHaveBeenCalledWith('rescheduleOldVisitKept', { new_id: 'appt-new', old_id: 'not-mine' })
  })

  it('the "new" visit is the old one itself (same day and time asked again): it is not cancelled', async () => {
    const services = buildMockServices()
    services.createAppointment.mockResolvedValue({ status: 'created', appointment_id: 'appt-1', already_booked: true })
    const r = await handleCreateBooking('', atYes(), services, buildMockLlm())

    expect(services.cancelAppointment).not.toHaveBeenCalled()
    expect(r).toMatchObject({ nextState: 'DONE', response: BOOKED })
    expect(r.contextUpdates).toMatchObject({ booking_id: null, reschedule_from_id: null })
    expect(notifyAdmins).not.toHaveBeenCalled() // nothing was written and nothing moved
  })

  // A turn that wrote the new visit and then failed told nobody. The next yes finds that visit and cancels the old one:
  // this is the turn in which the visit moved, so this is the turn that tells the owners, once.
  it('the new visit was already written by a turn that failed, and the old one is cancelled now: the owners read the move', async () => {
    const services = buildMockServices()
    services.createAppointment.mockResolvedValue({ status: 'created', appointment_id: 'appt-new', already_booked: true })
    services.cancelAppointment.mockResolvedValue({ status: 'cancelled' })
    const r = await handleCreateBooking('', atYes(), services, buildMockLlm())

    expect(services.cancelAppointment).toHaveBeenCalledTimes(1)
    expect(r.response).toBe(`${MOVED}\n\n${BOOKED}`)
    expect(notifyAdmins).toHaveBeenCalledTimes(1)
    expect(notifyAdmins).toHaveBeenCalledWith('appointmentRescheduled', expect.objectContaining({
      old_date: '2026-12-14', old_time: '14:00', ...NEW_VISIT,
    }))
  })

  it('a booking that is not a reschedule cancels nothing', async () => {
    const services = buildMockServices()
    services.createAppointment.mockResolvedValue({ status: 'created', appointment_id: 'appt-new' })
    const r = await handleCreateBooking('', atYes({ reschedule_from_id: null }), services, buildMockLlm())

    expect(services.cancelAppointment).not.toHaveBeenCalled()
    expect(r.response).toBe(BOOKED)
  })
})
