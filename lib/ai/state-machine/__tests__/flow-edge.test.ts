// lib/ai/state-machine/__tests__/flow-edge.test.ts
// The loose ends of the flow, through the real engine and handlers. Services are mocked at the boundary.

import { REPLIES } from '@/lib/ai/replies'
import { buildMockLlm, buildMockServices, confirmPhoneWithCode, makeContext, startConversation } from './helpers'
import type { CarolState, SessionContext } from '../types'

jest.mock('@/lib/utils', () => ({ ...jest.requireActual('@/lib/utils'), todayNY: () => '2026-12-07' })) // a Monday
jest.mock('@/lib/ai/coverage', () => ({ getServiceAreaCities: async () => ({ nc: ['Charlotte'], sc: ['Fort Mill'] }) }))
jest.mock('@/lib/tracking/server', () => ({
  fireServerConversion: jest.fn((input: { eventName: string; userData?: unknown; customData?: unknown }) => ({
    eventId: 'evt-1', eventName: input.eventName, userData: input.userData, customData: input.customData,
  })),
}))

const OLD_ADDRESS = '1 Old Rd, Fort Mill, SC 29708'
const NEW_ADDRESS = '55 Oak St, Fort Mill, SC 29708'
const VISIT = { id: 'appt-1', date: '2026-12-14', time: '14:00', end_time: '16:00', status: 'agendado', service_type: 'visit' }

/** A session of a customer whose account is open (the code was typed). */
const customer = (o: Partial<SessionContext> = {}) => makeContext({
  state: 'DETECT_INTENT', is_returning: true, phone_verified: true, cliente_id: 'client-001', cliente_nome: 'Jane Doe',
  cliente_telefone: '7045559876', cliente_endereco: OLD_ADDRESS, cliente_zip: '29708', ...o,
})

function chat(initial: SessionContext, extracts: Record<string, unknown> = {}) {
  const services = buildMockServices(initial)
  services.checkZipCoverage.mockResolvedValue({ covered: true, area_name: 'Fort Mill', additional_fee: 0 })
  services.createLead.mockResolvedValue({ status: 'existing', client_id: 'client-001', client_name: 'Jane Doe', message: '' })
  services.updateLead.mockResolvedValue({ status: 'updated', client_id: 'client-001', updated_fields: ['endereco_completo', 'zip_code'] })
  services.scheduleCallback.mockResolvedValue({ status: 'scheduled', callback_id: 'cb-1', message: '' })
  services.cancelAppointment.mockResolvedValue({ status: 'cancelled' })
  const llm = buildMockLlm(extracts)
  return { services, llm, ...startConversation(services, llm, `edge-${Math.random()}`) }
}

describe('returning customer with a new address', () => {
  it('saves a new address given by a returning customer', async () => {
    const { services, say, context } = chat(customer({ state: 'CONFIRM_ADDRESS' }), { address: { address: NEW_ADDRESS, zip_code: '29708' } })

    expect(await say('no')).toBe(REPLIES.ask_address_again({}))
    expect(services.updateLead).not.toHaveBeenCalled()
    await say(NEW_ADDRESS)
    expect(services.checkZipCoverage).toHaveBeenCalledWith('29708')
    expect(services.updateLead).toHaveBeenCalledTimes(1)
    expect(services.updateLead).toHaveBeenCalledWith('client-001', { endereco_completo: NEW_ADDRESS, zip_code: '29708' })
    expect(context()).toMatchObject({ cliente_endereco: NEW_ADDRESS, cliente_zip: '29708' })
  })
})

describe('a lead who already has a visit booked', () => {
  const lead = (visits: typeof VISIT[]) => ({
    found: true as const, client_id: 'client-001',
    customer: {
      id: 'client-001', name: 'Jane Doe', phone: '7045559876', email: null, address: OLD_ADDRESS, zip_code: '29708', city: null, state: null,
      status: 'lead', has_pets: false, pets_details: null, notes: null, preferred_channel: null, has_completed_services: false,
    },
    upcoming_appointments: visits,
  })

  async function newSession(visits: typeof VISIT[]) {
    const c = chat(makeContext())
    c.services.findCustomerByPhone.mockResolvedValue(lead(visits))
    c.services.getClientHistory.mockResolvedValue({
      client_id: 'client-001', appointments: visits.map(v => ({ ...v, value: null })), total_appointments: visits.length, total_spent: 0, is_returning: true,
    })
    await c.say('hi')
    await c.say('704-555-9876')
    return { ...c, opened: await confirmPhoneWithCode(c.say) }
  }

  it('lets a lead with a booked visit cancel it in a new session', async () => {
    const { services, llm, say, context, opened } = await newSession([VISIT])

    // Not the first-visit explanation: the visit is already booked
    expect(opened).toBe(REPLIES.greet_returning({ name: 'Jane Doe' }))
    expect(context()).toMatchObject({ state: 'DETECT_INTENT', cliente_id: 'client-001', phone_verified: true })

    llm.classifyIntent.mockResolvedValue('cancel')
    expect(await say('I need to cancel my visit')).toBe(
      'Here are your upcoming visits:\n1. Monday, December 14 at 2:00 PM — Free estimate visit\nWhich one? (reply with the number)')
    expect(context().state).toBe('SELECT_APPOINTMENT')
    await say('1')
    expect(services.cancelAppointment).not.toHaveBeenCalled()
    expect(await say('yes')).toBe(REPLIES.cancel_success({ date: '2026-12-14', time: '14:00' }))
    expect(services.cancelAppointment).toHaveBeenCalledWith('appt-1', 'client-001', 'Cancelled via chat')
  })

  it.each([
    ['no visit ahead', []],
    ['only a visit that cannot be cancelled any more', [{ ...VISIT, status: 'em_andamento' }]],
  ])('a lead with %s still gets the first-visit explanation', async (_what, visits) => {
    const { context, opened } = await newSession(visits)
    expect(opened).toBe(REPLIES.explain_first_visit_returning({ name: 'Jane Doe' }))
    expect(context().state).toBe('COLLECT_VISIT_PREFERENCES')
  })
})

describe('call back', () => {
  /** An existing account that was NOT opened: 3 wrong codes, or no SMS. Nothing of it is in the session. */
  const locked = (state: CarolState) => makeContext({ state, cliente_telefone: '7045559876', pending_cliente_id: 'client-001' })

  it('callback flow always ends', async () => {
    const { services, say, context } = chat(customer({ state: 'ASK_CALLBACK_TIME' }))

    expect(await say('hmm ok')).toBe(REPLIES.ask_callback_time({})) // any text moves on
    expect(context().state).toBe('SCHEDULE_CALLBACK')
    expect(await say('whenever you can')).toBe(REPLIES.ask_callback_time_again({}))
    expect(services.scheduleCallback).not.toHaveBeenCalled()
    // The second answer with no time in it: scheduled anyway, and no time is quoted back as the customer's
    expect(await say('I really do not know')).toBe('Done, Jane! Someone from our team will call you back.')
    expect(services.scheduleCallback).toHaveBeenCalledTimes(1)
    expect(services.scheduleCallback).toHaveBeenCalledWith(expect.objectContaining({
      client_id: 'client-001', phone: '7045559876', preferred_time: 'any time',
    }))
    expect(context()).toMatchObject({ state: 'DONE', _callback_retries: 0 })
  })

  it('a time on the second try is the time scheduled', async () => {
    const { services, say } = chat(customer({ state: 'ASK_CALLBACK_TIME' }))
    await say('yes please')
    await say('not sure')
    expect(await say('3pm')).toBe('Done, Jane! Someone from our team will call you around 3:00 PM.')
    expect(services.scheduleCallback).toHaveBeenCalledWith(expect.objectContaining({ preferred_time: '15:00' }))
  })

  it('the tries of an earlier call back do not count for the next one', async () => {
    const { services, say } = chat(customer({ state: 'ASK_CALLBACK_TIME', _callback_retries: 7 }))
    await say('yes please')
    expect(await say('not sure')).toBe(REPLIES.ask_callback_time_again({}))
    expect(services.scheduleCallback).not.toHaveBeenCalled()
  })

  it('ends the same way after the booking limit', async () => {
    const { services, say, context } = chat(customer({
      state: 'CONFIRM_SUMMARY', service_type: 'regular', duration_minutes: 120, selected_date: '2026-12-14', selected_time: '14:00',
    }))
    services.createAppointment.mockResolvedValue({ status: 'limit' })

    expect(await say('yes')).toBe(REPLIES.booking_limit({}))
    await say('yes')
    await say('any')
    expect(await say('no idea')).toBe('Done, Jane! Someone from our team will call you back.')
    expect(context().state).toBe('DONE')
  })

  it.each(['verify_failed', 'verify_unavailable'] as const)('ends the same way after %s, with nothing of the unopened account', async () => {
    const { services, say, context } = chat(locked('ASK_CALLBACK_TIME'))

    const replies = [await say('yes'), await say('whenever'), await say('you choose')]
    expect(replies).toEqual([
      REPLIES.ask_callback_time({}), REPLIES.ask_callback_time_again({}), 'Done! Someone from our team will call you back.',
    ])
    expect(services.scheduleCallback).toHaveBeenCalledWith(expect.objectContaining({ client_id: null, preferred_time: 'any time' }))
    expect(JSON.stringify(services.scheduleCallback.mock.calls)).not.toContain('client-001')
    expect(context()).toMatchObject({ state: 'DONE', cliente_id: null, cliente_nome: null, phone_verified: false })
    expect(services.findCustomerByPhone).not.toHaveBeenCalled()
  })
})

describe('allergy info', () => {
  it('appends allergy info to existing notes', async () => {
    const { services, llm, say, context } = chat(customer())
    services.appendLeadNote.mockResolvedValue({ status: 'updated', client_id: 'client-001', updated_fields: ['notas'] })
    llm.classifyIntent.mockResolvedValue('allergy_info')

    expect(await say('I have an allergy')).toBe(REPLIES.ask_allergy_info({}))
    expect(await say('bleach')).toBe(REPLIES.allergy_info_saved({}))
    // The service reads the current notes and adds the line; nothing here may overwrite them
    expect(services.appendLeadNote).toHaveBeenCalledWith('client-001', 'Allergy: bleach')
    expect(services.updateLead).not.toHaveBeenCalled()
    expect(context().allergy_info).toBe('bleach')
  })

  it.each([
    ['not_found', () => Promise.resolve({ status: 'not_found', client_id: 'client-001', updated_fields: [] })],
    ['a failure', () => Promise.reject(new Error('network'))],
  ])('the note is not written (%s): Carol does not say it was saved', async (_how, outcome) => {
    const { services, llm, say } = chat(customer({ state: 'SAVE_ALLERGY_INFO' }))
    ;(services.appendLeadNote as jest.Mock).mockImplementation(outcome)
    llm.classifyIntent.mockResolvedValue('unknown')

    expect(await say('bleach')).toBe(REPLIES.update_failed({}))
  })
})
