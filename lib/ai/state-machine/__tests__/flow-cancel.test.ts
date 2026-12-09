// lib/ai/state-machine/__tests__/flow-cancel.test.ts
// A returning customer cancels a visit, through the real engine and handlers. Services are mocked at the boundary.
//
//   DETECT_INTENT → (SHOW_APPOINTMENTS) the list → SELECT_APPOINTMENT → (CONFIRM_CANCEL) the question
//     → "yes" → (CANCEL_APPOINTMENT) the only step that cancels → DONE

import { REPLIES } from '@/lib/ai/replies'
import { notifyAdmins } from '@/lib/services/evolutionService'
import { handleCancelAppointment } from '../handlers/cancel'
import { buildMockLlm, buildMockServices, makeContext, startConversation } from './helpers'
import type { SessionContext } from '../types'

jest.mock('@/lib/utils', () => ({ ...jest.requireActual('@/lib/utils'), todayNY: () => '2026-12-07' })) // a Monday
jest.mock('@/lib/services/evolutionService', () => ({ notifyAdmins: jest.fn(async () => undefined) }))

const VISITS = [
  { id: 'appt-1', service_type: 'regular', date: '2026-12-14', time: '14:00', status: 'agendado', value: 150 },
  { id: 'appt-2', service_type: 'deep', date: '2026-12-21', time: '09:00', status: 'confirmado', value: 250 },
]
// Never listed: already happened, already cancelled, or in a status the service does not cancel
const NOT_LISTED = [
  { id: 'appt-old', service_type: 'regular', date: '2026-11-30', time: '14:00', status: 'concluido', value: 150 },
  { id: 'appt-gone', service_type: 'regular', date: '2026-12-15', time: '10:00', status: 'cancelado', value: 150 },
  { id: 'appt-running', service_type: 'regular', date: '2026-12-07', time: '09:00', status: 'em_andamento', value: 150 },
  { id: 'appt-odd', service_type: 'deep', date: '2026-12-16', time: '09:00', status: 'nao_compareceu', value: 150 },
]
const LIST =
`Here are your upcoming visits:
1. Monday, December 14 at 2:00 PM — Regular cleaning
2. Monday, December 21 at 9:00 AM — Deep cleaning
Which one? (reply with the number)`
const QUESTION = "Just to confirm: you'd like to cancel your visit on Monday, December 14 at 2:00 PM? (yes / no)"

const customer = (o: Partial<SessionContext> = {}) => makeContext({
  state: 'DETECT_INTENT', is_returning: true, phone_verified: true, cliente_id: 'client-001', cliente_nome: 'Jane Doe', cliente_telefone: '7045559876',
  cliente_endereco: '456 Oak Ave, Fort Mill, SC 29708', cliente_zip: '29708', ...o,
})

function setup(o: Partial<SessionContext> = {}) {
  const services = buildMockServices(customer(o))
  services.getClientHistory.mockResolvedValue({
    client_id: 'client-001', appointments: [...VISITS, ...NOT_LISTED], total_appointments: 6, total_spent: 0, is_returning: true,
  })
  services.cancelAppointment.mockResolvedValue({ status: 'cancelled' })
  const llm = buildMockLlm()
  llm.classifyIntent.mockResolvedValue('cancel')
  return { services, llm, ...startConversation(services, llm, `cancel-${Math.random()}`) }
}

/** Up to "cancel this visit? (yes / no)" for the first visit of the list. Returns that question. */
async function toQuestion(say: (message: string) => Promise<string>): Promise<string> {
  await say('I want to cancel my appointment')
  return say('1')
}

beforeEach(() => (notifyAdmins as jest.Mock).mockClear())

describe('returning customer cancels a visit', () => {
  it('the model conversation: nothing is cancelled before the yes', async () => {
    const { services, say, context } = setup()

    expect(await say('I want to cancel my appointment')).toBe(LIST) // only what is still ahead
    expect(services.getClientHistory).toHaveBeenCalledWith('client-001')
    expect(context().state).toBe('SELECT_APPOINTMENT')

    expect(await say('1')).toBe(QUESTION)
    expect(context()).toMatchObject({ state: 'CONFIRM_CANCEL', target_appointment_id: 'appt-1' })
    expect(services.cancelAppointment).not.toHaveBeenCalled()

    expect(await say('yes')).toBe('Done — your visit on Monday, December 14 at 2:00 PM is cancelled. Anything else I can help with?')
    expect(services.cancelAppointment).toHaveBeenCalledTimes(1)
    expect(services.cancelAppointment).toHaveBeenCalledWith('appt-1', 'client-001', 'Cancelled via chat')
    expect(context()).toMatchObject({ state: 'DONE', target_appointment_id: null })
    // The owners are told once, with what they need to act on it
    expect(notifyAdmins).toHaveBeenCalledTimes(1)
    expect(notifyAdmins).toHaveBeenCalledWith('appointmentCancelled', expect.objectContaining({
      name: 'Jane Doe', phone: '7045559876', service: 'regular', date: '2026-12-14', time: '14:00',
    }))
  })

  it('does not cancel when the answer is unclear', async () => {
    const { services, llm, say, context } = setup()
    await toQuestion(say)
    llm.classifyIntent.mockClear()

    expect(await say('hmm what time was it?')).toBe(QUESTION)
    expect(context()).toMatchObject({ state: 'CONFIRM_CANCEL', target_appointment_id: 'appt-1' })
    expect(await say('is it the deep cleaning one')).toBe(QUESTION)
    expect(await say('maybe')).toBe(REPLIES.callback_offer({})) // the third time: a person takes over
    expect(context().state).toBe('ASK_CALLBACK_TIME')
    expect(services.cancelAppointment).not.toHaveBeenCalled()
    expect(llm.classifyIntent).not.toHaveBeenCalled() // a writing step: the model is never asked
  })

  it('cancels only the customer own appointment', async () => {
    const { services, say, context } = setup()
    // The service finds no such visit OF THIS CLIENT (someone else's, already cancelled, already done)
    services.cancelAppointment.mockResolvedValue({ status: 'not_found' })
    await toQuestion(say)

    // What the schedule holds now: that visit is gone from it
    services.getClientHistory.mockResolvedValue({
      client_id: 'client-001', appointments: [VISITS[1]], total_appointments: 1, total_spent: 0, is_returning: true,
    })

    const reply = await say('yes')
    expect(services.cancelAppointment).toHaveBeenCalledTimes(1)
    expect(services.cancelAppointment).toHaveBeenCalledWith('appt-1', 'client-001', expect.any(String))
    // Trying again would never work: say it is not on the schedule and show what is
    expect(reply).toBe(
`That visit is no longer on the schedule, so there is nothing to cancel.

Here are your upcoming visits:
1. Monday, December 21 at 9:00 AM — Deep cleaning
Which one? (reply with the number)`)
    expect(reply).not.toMatch(/is cancelled|try again/)
    expect(context()).toMatchObject({ state: 'SELECT_APPOINTMENT', target_appointment_id: null, appointments: [VISITS[1]] })
    expect(notifyAdmins).not.toHaveBeenCalled() // nothing was cancelled now: no alert (a repeated "yes" lands here)
  })

  it('the visit is gone and it was the last one: says so, with no empty list', async () => {
    const { services, say, context } = setup()
    services.cancelAppointment.mockResolvedValue({ status: 'not_found' })
    await toQuestion(say)
    services.getClientHistory.mockResolvedValue({ client_id: 'client-001', appointments: [], total_appointments: 0, total_spent: 0, is_returning: true })

    expect(await say('yes')).toBe(`${REPLIES.cancel_not_found({})}\n\n${REPLIES.no_upcoming_appointments({ name: 'Jane Doe' })}`)
    expect(context()).toMatchObject({ state: 'DETECT_INTENT', schedule_offered: true })
  })

  it('ignores an appointment id that is not in the session list', async () => {
    const { services, say, context } = setup({ state: 'CONFIRM_CANCEL', target_appointment_id: 'not-mine', appointments: VISITS })

    // Not an odd extra turn: the list comes back in the same reply
    expect(await say('yes')).toBe(LIST)
    expect(context()).toMatchObject({ state: 'SELECT_APPOINTMENT', target_appointment_id: null })
    expect(services.cancelAppointment).not.toHaveBeenCalled()
  })

  it('CANCEL_APPOINTMENT itself refuses an id that is not in the list, or a session without a client', async () => {
    const services = buildMockServices()
    const notListed = await handleCancelAppointment('', customer({ target_appointment_id: 'not-mine', appointments: VISITS }), services, buildMockLlm())
    expect(notListed).toMatchObject({ nextState: 'SHOW_APPOINTMENTS', response: '', silent: true, contextUpdates: { target_appointment_id: null } })

    const noClient = await handleCancelAppointment('', customer({ cliente_id: null, target_appointment_id: 'appt-1', appointments: VISITS }), services, buildMockLlm())
    expect(noClient).toMatchObject({ nextState: 'COLLECT_PHONE', response: REPLIES.no_client_id({}) })

    expect(services.cancelAppointment).not.toHaveBeenCalled()
  })

  it('CANCEL_APPOINTMENT reached by a new message (the last turn failed) asks again instead of cancelling', async () => {
    const { services, say, context } = setup({ state: 'CANCEL_APPOINTMENT', target_appointment_id: 'appt-1', appointments: VISITS })

    expect(await say('wait, which one was it?')).toBe(QUESTION)
    expect(context().state).toBe('CONFIRM_CANCEL')
    expect(services.cancelAppointment).not.toHaveBeenCalled()
  })

  it.each(['no', 'keep it', 'never mind'])('"%s" keeps the visit', async text => {
    const { services, say, context } = setup()
    await toQuestion(say)

    expect(await say(text)).toBe(REPLIES.cancel_aborted({}))
    expect(services.cancelAppointment).not.toHaveBeenCalled()
    expect(context()).toMatchObject({ state: 'DETECT_INTENT', target_appointment_id: null })
  })

  it('a number that is not on the list is asked again', async () => {
    const { services, say, context } = setup()
    await say('I want to cancel my appointment')

    expect(await say('7')).toBe(REPLIES.invalid_selection({}))
    expect(context()).toMatchObject({ state: 'SELECT_APPOINTMENT', target_appointment_id: null })
    expect(services.cancelAppointment).not.toHaveBeenCalled()
  })

  it('no upcoming visits: says so, cancels nothing', async () => {
    const { services, say, context } = setup()
    services.getClientHistory.mockResolvedValue({
      client_id: 'client-001', appointments: NOT_LISTED, total_appointments: 2, total_spent: 0, is_returning: true,
    })

    expect(await say('cancel my appointment')).toBe('Jane, you have no upcoming visits. Would you like to schedule one?')
    expect(context().state).toBe('DETECT_INTENT')
    expect(services.cancelAppointment).not.toHaveBeenCalled()
  })

  it.each([
    ['yes', "Is 456 Oak Ave, Fort Mill, SC 29708 still the right address for your visit?", 'CONFIRM_ADDRESS'],
    ['no thanks', REPLIES.anything_else({}), 'DETECT_INTENT'],
  ])('"Would you like to schedule one?": "%s" is read by code, not by the model', async (answer, reply, state) => {
    const { services, llm, say, context } = setup()
    services.getClientHistory.mockResolvedValue({ client_id: 'client-001', appointments: [], total_appointments: 0, total_spent: 0, is_returning: true })
    await say('cancel my appointment')
    llm.classifyIntent.mockClear()

    expect(await say(answer)).toBe(reply)
    expect(context()).toMatchObject({ state, schedule_offered: false })
    expect(llm.classifyIntent).not.toHaveBeenCalled()
  })

  it('the cancel fails: Carol says so and never says it is cancelled', async () => {
    const { services, say, context } = setup()
    services.cancelAppointment.mockRejectedValue(new Error('cancelAppointment failed'))
    await toQuestion(say)

    expect(await say('yes')).toBe(REPLIES.cancel_error({}))
    expect(context()).toMatchObject({ state: 'DETECT_INTENT', target_appointment_id: null })
  })
})
