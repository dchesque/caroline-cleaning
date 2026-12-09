// lib/ai/state-machine/__tests__/flow-edge.test.ts
// The loose ends of the flow, through the real engine and handlers. Services are mocked at the boundary.

import { REPLIES } from '@/lib/ai/replies'
import { logger } from '@/lib/logger'
import { fireServerConversion } from '@/lib/tracking/server'
import { notifyAdmins } from '@/lib/services/evolutionService'
import { buildMockLlm, buildMockServices, confirmPhoneWithCode, makeContext, SMS_CODE, startConversation } from './helpers'
import type { CarolState, SessionContext } from '../types'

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
beforeEach(() => alert.mockClear())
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

  it('pet and allergy info given before the code is written to the account once the code opens it', async () => {
    const c = chat(makeContext({ state: 'COLLECT_PHONE', pending_lead_info: { pets: 'one cat', allergy: 'bleach' } }))
    c.services.findCustomerByPhone.mockResolvedValue(lead([VISIT]))
    c.services.appendPetDetails.mockResolvedValue({ status: 'updated', client_id: 'client-001', updated_fields: ['tem_pets', 'pets_detalhes'] })
    c.services.appendLeadNote.mockResolvedValue({ status: 'updated', client_id: 'client-001', updated_fields: ['notas'] })

    await c.say('704-555-9876')
    await c.say('yes')
    expect(c.services.appendPetDetails).not.toHaveBeenCalled() // nothing is written to an account that is not open
    expect(c.services.appendLeadNote).not.toHaveBeenCalled()
    await c.say(SMS_CODE)
    expect(c.services.appendPetDetails).toHaveBeenCalledWith('client-001', 'one cat')
    expect(c.services.appendLeadNote).toHaveBeenCalledWith('client-001', 'Allergy: bleach')
    expect(c.context()).toMatchObject({ cliente_id: 'client-001', pending_lead_info: null, pets_info: 'one cat', allergy_info: 'bleach' })
  })
})

describe('call back', () => {
  /** An existing account that was NOT opened: 3 wrong codes, or no SMS. Nothing of it is in the session. */
  const locked = (state: CarolState) => makeContext({ state, cliente_telefone: '7045559876', pending_cliente_id: 'client-001' })

  it('callback flow always ends', async () => {
    const { services, say, context } = chat(customer({ state: 'ASK_CALLBACK_TIME' }))

    expect(await say('yes please')).toBe(REPLIES.ask_callback_time({}))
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
    // The owners are told who to call; "any time" is ours, so no time goes in the alert
    expect(alert).toHaveBeenCalledTimes(1)
    expect(alert).toHaveBeenCalledWith('callbackRequested', {
      name: 'Jane Doe', phone: '7045559876', time: null, said: 'whenever you can / I really do not know',
    })
  })

  it('a time on the second try is the time scheduled', async () => {
    const { services, say } = chat(customer({ state: 'ASK_CALLBACK_TIME' }))
    await say('yes please')
    await say('not sure')
    expect(await say('3pm')).toBe('Done, Jane! Someone from our team will call you around 3:00 PM.')
    expect(services.scheduleCallback).toHaveBeenCalledWith(expect.objectContaining({ preferred_time: '15:00' }))
  })

  // Only one HH:MM is stored as the time: the day, and anything else written, reach the person who calls in the note
  it('what the customer wrote goes with the call back: the day is not lost', async () => {
    const { services, say, context } = chat(customer({ state: 'SCHEDULE_CALLBACK' }))
    expect(await say(' Friday at 3pm ')).toBe('Done, Jane! Someone from our team will call you around 3:00 PM.')
    expect(services.scheduleCallback).toHaveBeenCalledWith(expect.objectContaining({
      preferred_time: '15:00', notes: 'Callback requested via chat. Customer wrote: "Friday at 3pm"',
    }))
    expect(alert).toHaveBeenCalledWith('callbackRequested', { name: 'Jane Doe', phone: '7045559876', time: '15:00', said: 'Friday at 3pm' })
    expect(context().callback_said).toBeNull()
  })

  it('an answer with no number in it is not sent to the model: Carol never promises an hour the customer did not write', async () => {
    // a model that always finds 9 AM
    const { services, llm, say } = chat(customer({ state: 'ASK_CALLBACK_TIME' }), { callback_time: { time: '09:00' } })
    await say('sure, call me on friday') // the offer accepted, with a day in it
    expect(await say('tomorrow morning')).toBe(REPLIES.ask_callback_time_again({}))
    expect(await say('in the morning is best')).toBe('Done, Jane! Someone from our team will call you back.')
    expect(llm.extract).not.toHaveBeenCalled()
    expect(services.scheduleCallback).toHaveBeenCalledWith(expect.objectContaining({
      preferred_time: 'any time',
      notes: 'Callback requested via chat. Customer wrote: "sure, call me on friday / tomorrow morning / in the morning is best"',
    }))
  })

  it('what was written for a call back that was refused does not go with a later one', async () => {
    const refused = chat(customer({ state: 'SCHEDULE_CALLBACK' }))
    await refused.say('maybe friday')
    expect(refused.context().callback_said).toBe('maybe friday')
    await refused.say('no thanks')
    expect(refused.context().callback_said).toBeNull()

    // and a new offer starts clean, whatever an older session left behind
    const { services, say } = chat(customer({ state: 'ASK_CALLBACK_TIME', callback_said: 'maybe friday' }))
    await say('yes')
    await say('2pm')
    expect(services.scheduleCallback).toHaveBeenCalledWith(expect.objectContaining({ notes: 'Callback requested via chat. Customer wrote: "2pm"' }))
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

  // ── A "no" to the call back records nothing ──
  const nothingRecorded = (services: ReturnType<typeof chat>['services']) => {
    expect(services.scheduleCallback).not.toHaveBeenCalled()
    expect(conversion).not.toHaveBeenCalled()
  }

  it.each(['no', 'No thanks', 'nope', 'never mind', 'nevermind', "no, don't call me", 'no need, thanks', '👎', "I'm good", 'im good thanks'])(
    '"%s" at the offer: no call back is recorded', async no => {
      const { services, llm, say, context } = chat(customer({ state: 'ASK_CALLBACK_TIME' }))

      expect(await say(no)).toBe(REPLIES.anything_else({}))
      expect(context().state).toBe('DETECT_INTENT')
      nothingRecorded(services)
      expect(llm.classifyIntent).not.toHaveBeenCalled() // read by code
    })

  it.each(['no', 'never mind', "don't call me", "I'm fine"])('"%s" at the time question: no call back is recorded', async no => {
    const { services, say, context } = chat(customer({ state: 'ASK_CALLBACK_TIME' }))

    expect(await say('ok')).toBe(REPLIES.ask_callback_time({}))
    expect(await say(no)).toBe(REPLIES.anything_else({}))
    expect(context()).toMatchObject({ state: 'DETECT_INTENT', _callback_retries: 0 })
    nothingRecorded(services)
  })

  // The offer is a yes/no question: a no in any wording records nothing, at the offer and at the time question
  it.each(["I don't want a call", "I said I don't want a call", 'no call please', 'not really', "I'd rather not", 'not now'])(
    '"%s" at the offer: no call back is recorded', async no => {
      const { services, llm, say, context } = chat(customer({ state: 'ASK_CALLBACK_TIME' }))

      expect(await say(no)).toBe(REPLIES.anything_else({}))
      expect(context().state).toBe('DETECT_INTENT')
      nothingRecorded(services)
      expect(llm.classifyIntent).not.toHaveBeenCalled()
    })

  it('the finding: three refusals in a row never become a call back', async () => {
    const { services, llm, say, context } = chat(customer({ state: 'SCHEDULE_CALLBACK' }), { callback_time: { time: '09:00' } })

    // Already at the time question (the old code asked it after any text), with a model that always finds a time
    expect(await say("I said I don't want a call")).toBe(REPLIES.anything_else({}))
    expect(context().state).toBe('DETECT_INTENT')
    expect(llm.extract).not.toHaveBeenCalled() // no time is looked for in a refusal
    nothingRecorded(services)

    const again = chat(customer({ state: 'SCHEDULE_CALLBACK', _callback_retries: 1 }), { callback_time: { time: '09:00' } })
    expect(await again.say('no call please')).toBe(REPLIES.anything_else({})) // the second answer without a time: still not "any time"
    nothingRecorded(again.services)
  })

  it('at the time question "not sure" is no time, not a refusal: the call that was accepted is still scheduled', async () => {
    const { services, say } = chat(customer({ state: 'ASK_CALLBACK_TIME' }))
    await say('yes')
    expect(await say("I'm not sure yet")).toBe(REPLIES.ask_callback_time_again({}))
    expect(await say("it doesn't matter to me")).toBe('Done, Jane! Someone from our team will call you back.')
    expect(services.scheduleCallback).toHaveBeenCalledWith(expect.objectContaining({ preferred_time: 'any time' }))
  })

  // ── The call was accepted: a time answer with a negation in it gives no time, and refuses nothing ──
  it.each([
    'not in the morning', 'any time but lunch', 'no rush', 'no specific time', 'no, anytime is fine',
    "I don't have a preference", "it doesn't really matter", "I can't do mornings",
  ])('"%s" at the time question keeps the accepted call: asked again, then scheduled as any time', async answer => {
    const { services, say, context } = chat(customer({ state: 'ASK_CALLBACK_TIME' }))

    await say('yes')
    expect(await say(answer)).toBe(REPLIES.ask_callback_time_again({}))
    expect(context().state).toBe('SCHEDULE_CALLBACK')
    expect(await say(answer)).toBe('Done, Jane! Someone from our team will call you back.')
    expect(services.scheduleCallback).toHaveBeenCalledTimes(1)
    expect(services.scheduleCallback).toHaveBeenCalledWith(expect.objectContaining({ preferred_time: 'any time' }))
  })

  it('no hour is read out of "not in the morning": a negated answer with no number is not sent to the model', async () => {
    const { services, llm, say } = chat(customer({ state: 'SCHEDULE_CALLBACK' }), { callback_time: { time: '09:00' } })

    expect(await say('not in the morning')).toBe(REPLIES.ask_callback_time_again({}))
    expect(llm.extract).not.toHaveBeenCalled()
    expect(services.scheduleCallback).not.toHaveBeenCalled()
  })

  it.each(["I said I don't want a call", 'no call please', "no, don't call me after all"])(
    '"%s" at the time question is still a refusal: nothing is recorded', async no => {
      const { services, llm, say, context } = chat(customer({ state: 'ASK_CALLBACK_TIME' }), { callback_time: { time: '09:00' } })

      await say('yes')
      expect(await say(no)).toBe(REPLIES.anything_else({}))
      expect(context().state).toBe('DETECT_INTENT')
      expect(llm.extract).not.toHaveBeenCalled()
      nothingRecorded(services)
    })

  // ── An offer made by a date or time step: a clock time typed there is for the visit, not for a call ──
  const SLOTS = [{ time: '10:00', end_time: '12:00' }, { time: '14:00', end_time: '16:00' }, { time: '16:00', end_time: '18:00' }]
  const booking = (o: Partial<SessionContext>) => customer({
    service_type: 'regular', duration_minutes: 120, selected_date: '2026-12-14', available_slots: SLOTS, ...o,
  })

  it('three unclear times, the offer, then "ok 2pm then": the time question again, and no call back', async () => {
    const { services, say, context } = chat(booking({ state: 'COLLECT_TIME' }))
    const open = ['10:00', '14:00', '16:00']

    await say('1pm')
    await say('what about noon')
    expect(await say('12:30?')).toBe(REPLIES.callback_offer({}))
    expect(context()).toMatchObject({ state: 'ASK_CALLBACK_TIME', previousState: 'COLLECT_TIME' })

    expect(await say('ok 2pm then')).toBe(REPLIES.ask_time({ date: '2026-12-14', slots: open }))
    expect(context()).toMatchObject({ state: 'COLLECT_TIME', retry_count: 0 })
    nothingRecorded(services)

    // The time, typed once more, is the time of the visit
    await say('2pm')
    expect(context()).toMatchObject({ state: 'CONFIRM_SUMMARY', selected_time: '14:00' })
    nothingRecorded(services)
  })

  it('the same at an offer made by the date step: the date question again, and no call back', async () => {
    const { services, say, context } = chat(booking({ state: 'ASK_CALLBACK_TIME', previousState: 'COLLECT_DATE', selected_date: null, available_slots: null }))

    expect(await say('I just want friday at 2pm')).toBe(REPLIES.ask_date({}))
    expect(context().state).toBe('COLLECT_DATE')
    nothingRecorded(services)
  })

  it('at an offer made by a date or time step, a plain yes still asks the time of the call', async () => {
    const { say, context } = chat(booking({ state: 'ASK_CALLBACK_TIME', previousState: 'COLLECT_TIME' }))
    expect(await say('yes please')).toBe(REPLIES.ask_callback_time({}))
    expect(context().state).toBe('SCHEDULE_CALLBACK')
  })

  // ── An acceptance with more words is an acceptance ──
  it.each(['yes but call after 5', 'sure, tomorrow morning', 'call me', 'ok call me', 'yes that would be great', 'Yes, in the afternoon'])(
    '"%s" at the offer accepts the call: the time is asked, read by code', async yes => {
      const { services, llm, say, context } = chat(customer({ state: 'ASK_CALLBACK_TIME' }))

      expect(await say(yes)).toBe(REPLIES.ask_callback_time({}))
      expect(context().state).toBe('SCHEDULE_CALLBACK')
      expect(llm.classifyIntent).not.toHaveBeenCalled()
      nothingRecorded(services) // nothing yet: the time comes next
    })

  it.each(['yes but no call', "sure, I'm good", 'yeah never mind', "yes? I just want to book", "ok I don't want a call"])(
    '"%s" at the offer is not an acceptance: the time of a call is not asked, nothing is recorded', async answer => {
      const { services, say, context } = chat(customer({ state: 'ASK_CALLBACK_TIME' }))

      expect(await say(answer)).not.toBe(REPLIES.ask_callback_time({}))
      expect(context().state).toBe('DETECT_INTENT')
      nothingRecorded(services)
    })

  // ── The sentence table: how each answer must end, through the real handlers ──
  // "offer" = the answer to "would you like a call back?"; "time question" = the call was already accepted.
  // `from` is the step that made the offer. The model finds no time, unless the row gives one (`model`).
  // Two rules it protects: a refusal never records a call back; an accepted call back is never dropped.
  type Ends = 'refused' | 'time asked' | 'recorded' | 'any time' | 'back to the time step' | 'back to the date step' | 'new request'
  interface Row { at: 'offer' | 'time question'; say: string; ends: Ends; from: CarolState | null; time?: string; model?: string }
  const rows = (at: Row['at'], ends: Ends, sentences: string[], o: Partial<Row> = {}): Row[] =>
    sentences.map(say => ({ at, say, ends, from: at === 'offer' ? null : 'ASK_CALLBACK_TIME', ...o }))

  it.each<Row>([
    ...rows('offer', 'refused', [
      'no', 'no thanks', "I don't want a call", "I don't want a call, it's too late", "no, don't call me after all",
      'not now, maybe later', 'no call before I decide', "no thanks, I'll call you at 2pm", "no, don't call me at 5",
      "don't call me before noon", 'not in the morning',
    ]),
    ...rows('offer', 'time asked', ['yes', 'yes please', 'ok', 'call me', 'ok call me', 'yes but call after 5', 'sure, tomorrow morning']),
    ...rows('offer', 'back to the time step', ['ok 2pm then'], { from: 'COLLECT_TIME' }),
    ...rows('offer', 'back to the date step', ['ok 2pm then'], { from: 'ASK_DATE' }),
    ...rows('offer', 'back to the date step', ['ok 2pm then'], { from: 'COLLECT_DATE' }),
    ...rows('offer', 'recorded', ['ok 2pm then'], { time: '14:00' }),
    ...rows('offer', 'recorded', ['yes, call me at 2pm'], { from: 'COLLECT_TIME', time: '14:00' }),
    ...rows('offer', 'new request', ['ok I just want to book for friday']),
    ...rows('time question', 'refused', [
      'no', 'no thanks', "I don't want a call", "I don't want a call, it's too late", "I said I don't want a call",
      'no call please', 'no call before I decide', "no, don't call me after all", "no thanks, I'll call you at 2pm",
      "no, don't call me at 5",
    ]),
    ...rows('time question', 'any time', [
      'not in the morning', 'any time but lunch', 'no rush', 'no specific time', 'no, anytime is fine',
      "I don't have a preference", "it doesn't really matter", "I can't do mornings", "don't call me before noon",
    ]),
    ...rows('time question', 'recorded', ['2pm'], { time: '14:00' }),
    // No am/pm: code does not guess the half of the day, the model reads it
    ...rows('time question', 'recorded', ['around 3'], { time: '15:00', model: '15:00' }),
    ...rows('time question', 'recorded', ['after 5'], { time: '17:00', model: '17:00' }),
  ])('$at (offer made by $from): "$say" → $ends', async ({ at, say: sentence, ends, from, time, model }) => {
    const start = (o: Partial<SessionContext> = {}) => chat(
      booking({ state: at === 'offer' ? 'ASK_CALLBACK_TIME' : 'SCHEDULE_CALLBACK', previousState: from, ...o }),
      model ? { callback_time: { time: model } } : {},
    )

    if (ends === 'refused') {
      // At the time question also after one answer with no time in it: the next one would be scheduled as "any time"
      for (const _callback_retries of at === 'offer' ? [0] : [0, 1]) {
        const c = start({ _callback_retries })
        expect(await c.say(sentence)).toBe(REPLIES.anything_else({}))
        expect(c.context().state).toBe('DETECT_INTENT')
        expect(c.llm.extract).not.toHaveBeenCalled() // no time is looked for in a refusal
        await c.say(sentence) // said again: still nothing
        nothingRecorded(c.services)
      }
      return
    }

    const { services, llm, say, context } = start()
    const reply = await say(sentence)
    expect(reply).not.toBe(REPLIES.anything_else({})) // never the reply to a refusal
    if (ends === 'recorded') {
      expect(services.scheduleCallback).toHaveBeenCalledTimes(1)
      expect(services.scheduleCallback).toHaveBeenCalledWith(expect.objectContaining({ preferred_time: time }))
      expect(context().state).toBe('DONE')
      return
    }
    if (ends === 'any time') {
      expect(reply).toBe(REPLIES.ask_callback_time_again({}))
      expect(context().state).toBe('SCHEDULE_CALLBACK')
      expect(await say(sentence)).toBe('Done, Jane! Someone from our team will call you back.')
      expect(services.scheduleCallback).toHaveBeenCalledTimes(1)
      expect(services.scheduleCallback).toHaveBeenCalledWith(expect.objectContaining({ preferred_time: 'any time' }))
      return
    }
    nothingRecorded(services)
    if (ends === 'time asked') {
      expect(reply).toBe(REPLIES.ask_callback_time({}))
      expect(context().state).toBe('SCHEDULE_CALLBACK')
      expect(llm.classifyIntent).not.toHaveBeenCalled()
    } else if (ends === 'back to the time step') {
      expect(reply).toBe(REPLIES.ask_time({ date: '2026-12-14', slots: ['10:00', '14:00', '16:00'] }))
      expect(context().state).toBe('COLLECT_TIME')
    } else if (ends === 'back to the date step') {
      expect(reply).toBe(REPLIES.ask_date({}))
      expect(context().state).toBe('COLLECT_DATE')
    } else {
      expect(reply).not.toBe(REPLIES.ask_callback_time({}))
      expect(context().state).toBe('DETECT_INTENT')
    }
  })

  it('an answer that is not about the call is a new request: the booking the customer asked for, never a call back', async () => {
    const { services, llm, say, context } = chat(customer({ state: 'ASK_CALLBACK_TIME' }))
    llm.classifyIntent.mockResolvedValue('schedule')

    expect(await say('what? I just want to book for friday')).toBe(REPLIES.confirm_address({ address: OLD_ADDRESS }))
    expect(context().state).toBe('CONFIRM_ADDRESS')
    nothingRecorded(services)
  })

  it('an answer that says nothing asks what the customer needs; a time at the offer is a yes with its time', async () => {
    const unclear = chat(customer({ state: 'ASK_CALLBACK_TIME' }))
    expect(await unclear.say('hmm what')).toBe(REPLIES.ask_intent({ name: 'Jane Doe' }))
    expect(unclear.context().state).toBe('DETECT_INTENT')
    nothingRecorded(unclear.services)

    const timed = chat(customer({ state: 'ASK_CALLBACK_TIME', _callback_retries: 7 }))
    expect(await timed.say('3pm works')).toBe('Done, Jane! Someone from our team will call you around 3:00 PM.')
    expect(timed.services.scheduleCallback).toHaveBeenCalledWith(expect.objectContaining({ preferred_time: '15:00' }))
  })

  it('the booking limit offers a call: a refusal records nothing', async () => {
    const { services, say, context } = chat(customer({
      state: 'CONFIRM_SUMMARY', service_type: 'regular', duration_minutes: 120, selected_date: '2026-12-14', selected_time: '14:00',
    }))
    services.createAppointment.mockResolvedValue({ status: 'limit' })

    expect(await say('yes')).toBe(REPLIES.booking_limit({}))
    expect(await say("I don't want a call, I want to book")).toBe(REPLIES.anything_else({}))
    expect(context().state).toBe('DETECT_INTENT')
    nothingRecorded(services)
  })

  it('"no" and then "no thanks": still nothing, however many times it is said', async () => {
    const { services, say, context } = chat(customer({ state: 'ASK_CALLBACK_TIME' }))

    await say('ok')
    expect(await say('hmm')).toBe(REPLIES.ask_callback_time_again({})) // one answer with no time in it
    expect(await say('no')).toBe(REPLIES.anything_else({})) // the second is a no, not "no time given"
    await say('no thanks')
    await say('no')
    expect(context().state).not.toBe('DONE')
    nothingRecorded(services)
  })

  it('a no that carries a time is a time, not a refusal', async () => {
    const { services, say } = chat(customer({ state: 'SCHEDULE_CALLBACK' }))
    expect(await say('no, 3pm')).toBe('Done, Jane! Someone from our team will call you around 3:00 PM.')
    expect(services.scheduleCallback).toHaveBeenCalledWith(expect.objectContaining({ preferred_time: '15:00' }))
  })

  it('a no from a session whose account was not opened: nothing recorded, and the account stays closed', async () => {
    const { services, say, context } = chat(locked('ASK_CALLBACK_TIME'))

    expect(await say('no thanks')).toBe(REPLIES.anything_else({}))
    nothingRecorded(services)
    expect(context()).toMatchObject({ cliente_id: null, phone_verified: false, pending_cliente_id: 'client-001' })
  })

  // ── A call back asked by a session that has no phone yet ──
  it('the phone could not be read: the call back waits and is recorded once, when a phone is confirmed', async () => {
    const { services, llm, say, context } = chat(makeContext({ state: 'COLLECT_PHONE', retry_count: 2 }))
    services.findCustomerByPhone.mockResolvedValue({ found: false })

    expect(await say('I do not have it with me')).toBe(REPLIES.max_retries_phone({}))
    expect(await say('yes please')).toBe(REPLIES.ask_callback_time({}))
    expect(await say('3pm')).toBe(REPLIES.callback_need_phone({}))
    expect(context()).toMatchObject({ state: 'COLLECT_PHONE', retry_count: 0, pending_callback: { preferred_time: '15:00' } })
    expect(services.scheduleCallback).not.toHaveBeenCalled()

    expect(await say('704-555-1234')).toBe(REPLIES.confirm_phone({ phone: '7045551234' }))
    expect(services.scheduleCallback).not.toHaveBeenCalled() // not before the number is confirmed
    expect(await say('yes')).toBe('Done! Someone from our team will call you around 3:00 PM.')
    expect(services.scheduleCallback).toHaveBeenCalledTimes(1)
    expect(services.scheduleCallback).toHaveBeenCalledWith(expect.objectContaining({
      client_id: null, phone: '7045551234', preferred_time: '15:00',
    }))
    expect(conversion.mock.calls.filter(([c]) => c.eventName === 'Contact')).toHaveLength(1)
    expect(alert).toHaveBeenCalledTimes(1) // not while it waited for the phone: once, when it was recorded
    expect(alert).toHaveBeenCalledWith('callbackRequested', { name: null, phone: '7045551234', time: '15:00', said: '3pm' })
    // A call back needs the number only: no account was looked up, no code texted, the session identifies nobody
    expect(services.findCustomerByPhone).not.toHaveBeenCalled()
    expect(services.sendVerificationCode).not.toHaveBeenCalled()
    expect(context()).toMatchObject({ state: 'DONE', pending_callback: null, retry_count: 0, cliente_id: null, phone_verified: false })

    // Asked for the phone again later (anything of an account needs it looked up): no second call back
    llm.classifyIntent.mockResolvedValue('cancel')
    expect(await say('cancel my visit')).toBe(REPLIES.no_client_id({}))
    await say('704-555-1234')
    expect(await say('yes')).toBe(REPLIES.ask_name({}))
    expect(services.findCustomerByPhone).toHaveBeenCalledTimes(1)
    expect(services.scheduleCallback).toHaveBeenCalledTimes(1)
  })

  it('the yes that records the waiting call back is read by code: the model cannot say it', async () => {
    const { services, llm, say, context } = chat(makeContext({
      state: 'CONFIRM_PHONE', cliente_telefone: '7045551234', pending_callback: { preferred_time: '15:00' },
    }))
    llm.classifyIntent.mockResolvedValue('yes')

    expect(await say('hmm, where did you get that')).toBe(REPLIES.confirm_phone({ phone: '7045551234' }))
    expect(llm.classifyIntent).not.toHaveBeenCalled()
    expect(services.scheduleCallback).not.toHaveBeenCalled()
    expect(conversion).not.toHaveBeenCalled()
    expect(context()).toMatchObject({ state: 'CONFIRM_PHONE', pending_callback: { preferred_time: '15:00' } })

    await say('yes')
    expect(services.scheduleCallback).toHaveBeenCalledTimes(1)
  })

  it('the number was corrected at the confirmation: the call back goes to the corrected one', async () => {
    const { services, say } = chat(makeContext({ state: 'SCHEDULE_CALLBACK' }))

    await say('3pm')
    await say('704-555-1234')
    await say("no, it's 704-555-9999")
    expect(services.scheduleCallback).not.toHaveBeenCalled()
    await say('yes')
    expect(services.scheduleCallback).toHaveBeenCalledTimes(1)
    expect(services.scheduleCallback).toHaveBeenCalledWith(expect.objectContaining({ phone: '7045559999', preferred_time: '15:00' }))
  })

  it('the waiting call back cannot be recorded: Carol says so, and it is not tried again behind her back', async () => {
    const { services, say, context } = chat(makeContext({
      state: 'CONFIRM_PHONE', cliente_telefone: '7045551234', pending_callback: { preferred_time: '15:00' },
    }))
    services.scheduleCallback.mockResolvedValue({ status: 'error', message: 'db' })

    expect(await say('yes')).toBe(REPLIES.callback_error({}))
    expect(context()).toMatchObject({ state: 'DETECT_INTENT', pending_callback: null })
    expect(conversion).not.toHaveBeenCalled()
    expect(alert).not.toHaveBeenCalled() // nothing recorded, nothing announced
  })
})

describe('"update my address"', () => {
  const REQUEST = `please update my address to ${NEW_ADDRESS}`
  function asked(initial: SessionContext, address: string) {
    const c = chat(initial, { client_update: { updates: { address } } })
    c.llm.classifyIntent.mockResolvedValue('update_info')
    return c
  }

  it('an address in our area is checked, then saved once', async () => {
    const { services, say, context } = asked(customer(), NEW_ADDRESS)
    services.updateLead.mockResolvedValue({ status: 'updated', client_id: 'client-001', updated_fields: ['endereco_completo', 'zip_code'] })

    // The value that was saved is in the reply: the customer can see what the model read
    expect(await say(REQUEST)).toBe('Done, I updated your address to 55 Oak St, Fort Mill, SC 29708.')
    expect(services.checkZipCoverage).toHaveBeenCalledWith('29708')
    expect(services.updateLead).toHaveBeenCalledTimes(1)
    expect(services.updateLead).toHaveBeenCalledWith('client-001', { endereco_completo: NEW_ADDRESS, zip_code: '29708' })
    expect(context()).toMatchObject({ cliente_endereco: NEW_ADDRESS, cliente_zip: '29708' })
  })

  it.each([
    ['a customer with an address on file', customer(), { cliente_endereco: OLD_ADDRESS, cliente_zip: '29708' }],
    ['a waitlist lead with none', customer({ cliente_endereco: null, cliente_zip: null }), { cliente_endereco: null, cliente_zip: null }],
  ])('an address outside our area, from %s: not saved, and no visit can be booked there', async (_who, initial, kept) => {
    const { services, llm, say, context } = asked(initial, UNCOVERED)
    services.checkZipCoverage.mockResolvedValue({ covered: false, area_name: null, additional_fee: 0 })

    expect(await say(`change my address to ${UNCOVERED}`)).toBe(REPLIES.zip_not_covered({ name: 'Jane Doe', cities: ['Charlotte NC', 'Fort Mill SC'] }))
    expect(services.checkZipCoverage).toHaveBeenCalledWith('28801')
    expect(services.updateLead).not.toHaveBeenCalled()
    expect(context()).toMatchObject({ state: 'DETECT_INTENT', update_request: null, ...kept })

    llm.classifyIntent.mockResolvedValue('schedule')
    expect(await say('book a cleaning')).not.toContain('Far Away')
    expect(JSON.stringify(context())).not.toContain('Far Away')
  })

  it('the area cannot be checked: nothing is saved, and Carol says so', async () => {
    const { services, say, context } = asked(customer(), NEW_ADDRESS)
    services.checkZipCoverage.mockRejectedValue(new Error('network'))

    expect(await say(REQUEST)).toBe(REPLIES.update_failed({}))
    expect(services.updateLead).not.toHaveBeenCalled()
    expect(context()).toMatchObject({ cliente_endereco: OLD_ADDRESS, cliente_zip: '29708' })
  })

  it.each([
    ['the area check failed', (s: ReturnType<typeof chat>['services']) => s.checkZipCoverage.mockRejectedValue(new Error('network'))],
    ['the write failed', (s: ReturnType<typeof chat>['services']) => s.updateLead.mockRejectedValue(new Error('network'))],
  ])('"...or have someone call you back?" (%s): a yes is read by code and asks the time of the call', async (_why, fail) => {
    const { services, llm, say } = asked(customer(), NEW_ADDRESS)
    fail(services)

    expect(await say(REQUEST)).toBe(REPLIES.update_failed({}))
    const asked_model = llm.classifyIntent.mock.calls.length
    expect(await say('yes')).toBe(REPLIES.ask_callback_time({}))
    expect(llm.classifyIntent.mock.calls.length).toBe(asked_model) // not the model: it would read "yes" as nothing
  })

  it('a name or an email is saved with no area check', async () => {
    const { services, llm, say } = chat(customer(), { client_update: { updates: { email: 'jane@example.com' } } })
    llm.classifyIntent.mockResolvedValue('update_info')
    services.updateLead.mockResolvedValue({ status: 'updated', client_id: 'client-001', updated_fields: ['email'] })

    expect(await say('my email is jane@example.com')).toBe(REPLIES.info_updated({ saved: [{ label: 'email', value: 'jane@example.com' }] }))
    expect(services.checkZipCoverage).not.toHaveBeenCalled()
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

  it('the note is what the customer typed, never a paraphrase by the model', async () => {
    const SAID = 'I am allergic to bleach and ammonia, please never use them'
    const allergy = chat(customer({ state: 'SAVE_ALLERGY_INFO' }), { allergy_info: { allergies: 'Sensitive to some cleaning products' } })
    allergy.services.appendLeadNote.mockResolvedValue({ status: 'updated', client_id: 'client-001', updated_fields: ['notas'] })
    await allergy.say(`  ${SAID}  `)
    expect(allergy.services.appendLeadNote).toHaveBeenCalledWith('client-001', `Allergy: ${SAID}`)
    expect(allergy.context().allergy_info).toBe(SAID)
    expect(allergy.llm.extract).not.toHaveBeenCalled()

    const PETS = 'two dogs, Rex bites strangers'
    const pets = chat(customer({ state: 'SAVE_PET_INFO' }), { pet_info: { pets: 'Two friendly dogs' } })
    pets.services.appendPetDetails.mockResolvedValue({ status: 'updated', client_id: 'client-001', updated_fields: ['tem_pets', 'pets_detalhes'] })
    await pets.say(PETS)
    expect(pets.services.appendPetDetails).toHaveBeenCalledWith('client-001', PETS)
    expect(pets.context().pets_info).toBe(PETS)
    expect(pets.llm.extract).not.toHaveBeenCalled()
  })

  it.each([
    ['not_found', () => Promise.resolve({ status: 'not_found', client_id: 'client-001', updated_fields: [] })],
    ['a failure', () => Promise.reject(new Error('network'))],
  ])('the note is not written (%s): Carol does not say it was saved', async (_how, outcome) => {
    const { services, llm, say } = chat(customer({ state: 'SAVE_ALLERGY_INFO' }))
    ;(services.appendLeadNote as jest.Mock).mockImplementation(outcome)
    llm.classifyIntent.mockResolvedValue('unknown')

    expect(await say('bleach')).toBe(REPLIES.update_failed({}))
    expect(await say('yes')).toBe(REPLIES.ask_callback_time({})) // the reply offered the call back
  })
})

// ── Items routed here by earlier reviews ──

/** A new customer who has given phone and name and is asked for the address. */
const newLead = (o: Partial<SessionContext> = {}) => makeContext({
  state: 'NEW_CUSTOMER_ADDRESS', cliente_nome: 'John Smith', cliente_telefone: '7045551234', ...o,
})
const UNCOVERED = '9 Far Away Rd, Asheville, NC 28801'
/** The "model": reads an address only from the messages listed, as { address, zip_code }. */
const addresses = (llm: ReturnType<typeof buildMockLlm>, known: Record<string, [string, string | null]>) =>
  (llm.extract as jest.Mock).mockImplementation(async (kind: string, message: string) =>
    kind === 'address' && known[message] ? { address: known[message][0], zip_code: known[message][1] } : null)
const leadEvents = () => conversion.mock.calls.filter(([c]) => c.eventName === 'Lead')

beforeEach(() => conversion.mockClear())

describe('an address that was never saved does not stay in the session', () => {
  it('no ZIP after three tries: the call-back offer leaves no address behind, and a later booking does not show it', async () => {
    const { services, llm, say, context } = chat(customer({ state: 'CONFIRM_ADDRESS' }))
    addresses(llm, { '55 Oak St, Fort Mill': ['55 Oak St, Fort Mill', null] })

    await say('no')
    expect(await say('55 Oak St, Fort Mill')).toBe(REPLIES.ask_zip({ address: '55 Oak St, Fort Mill' }))
    expect(context().cliente_endereco).toBeNull() // not an address of the client until it is checked and saved
    await say('55 Oak St, Fort Mill')
    expect(await say('55 Oak St, Fort Mill')).toBe(REPLIES.callback_offer_for({ item: 'ZIP code' }))
    expect(context()).toMatchObject({ state: 'ASK_CALLBACK_TIME', cliente_endereco: null, cliente_zip: null })
    expect(JSON.stringify(context())).not.toContain('55 Oak')
    expect(services.updateLead).not.toHaveBeenCalled()

    await say('yes')
    await say('3pm')
    llm.classifyIntent.mockResolvedValue('schedule')
    const reply = await say('I want to book a cleaning')
    expect(reply).not.toContain('55 Oak')
    expect(context().state).not.toBe('CONFIRM_ADDRESS')
  })

  it('a ZIP we do not cover, from a returning customer: nothing saved, nothing kept, and a later booking does not show it', async () => {
    const { services, llm, say, context } = chat(customer({ state: 'CONFIRM_ADDRESS' }))
    addresses(llm, { [UNCOVERED]: [UNCOVERED, '28801'] })
    services.checkZipCoverage.mockResolvedValue({ covered: false, area_name: null, additional_fee: 0 })

    await say('no')
    expect(await say(UNCOVERED)).toBe(REPLIES.zip_not_covered({ name: 'Jane Doe', cities: ['Charlotte NC', 'Fort Mill SC'] }))
    expect(context()).toMatchObject({ state: 'DONE', cliente_endereco: null, cliente_zip: null })
    expect(services.updateLead).not.toHaveBeenCalled()

    llm.classifyIntent.mockResolvedValue('schedule')
    expect(await say('book a cleaning anyway')).not.toContain('Far Away')
    expect(context().state).not.toBe('CONFIRM_ADDRESS')
  })

  it('a ZIP we do not cover, from a new customer: the waitlist lead holds no address a visit could be booked on', async () => {
    const { services, llm, say, context } = chat(newLead())
    addresses(llm, { [UNCOVERED]: [UNCOVERED, '28801'] })
    services.checkZipCoverage.mockResolvedValue({ covered: false, area_name: null, additional_fee: 0 })
    services.createLead.mockResolvedValue({ status: 'created', client_id: 'lead-9', client_name: 'John Smith', message: '' })

    await say(UNCOVERED)
    expect(services.createLead).toHaveBeenCalledTimes(1)
    const lead = services.createLead.mock.calls[0][0]
    expect(lead).toMatchObject({ name: 'John Smith', phone: '7045551234', zip_code: '28801' })
    expect(lead.address ?? null).toBeNull() // createAppointment refuses a client with no address on file
    expect(lead.notes).toContain(UNCOVERED) // the team still sees where the request came from
    expect(context()).toMatchObject({ state: 'DONE', cliente_endereco: null, cliente_zip: null })
    // The owners are told of the waitlist lead once, and that it is outside the area
    expect(alert).toHaveBeenCalledTimes(1)
    expect(alert).toHaveBeenCalledWith('newLead', expect.objectContaining({ name: 'John Smith', phone: '7045551234', source: expect.stringMatching(/fora da área/) }))
  })

  it('the area check fails: the address is asked again and not kept', async () => {
    const { services, llm, say, context } = chat(newLead())
    addresses(llm, { [NEW_ADDRESS]: [NEW_ADDRESS, '29708'] })
    services.checkZipCoverage.mockRejectedValue(new Error('network'))

    expect(await say(NEW_ADDRESS)).toBe(REPLIES.zip_check_error({}))
    expect(context()).toMatchObject({ state: 'NEW_CUSTOMER_ADDRESS', cliente_endereco: null, cliente_zip: null })
  })

  it.each([
    ['answers error', () => Promise.resolve({ status: 'error', client_id: null, client_name: null, message: 'db' })],
    ['throws', () => Promise.reject(new Error('network'))],
  ])('the lead cannot be created (the service %s): the address is not kept', async (_how, outcome) => {
    const { services, llm, say, context } = chat(customer({ state: 'CONFIRM_ADDRESS' }))
    addresses(llm, { [NEW_ADDRESS]: [NEW_ADDRESS, '29708'] })
    ;(services.createLead as jest.Mock).mockImplementation(outcome)

    await say('no')
    expect(await say(NEW_ADDRESS)).toBe(REPLIES.booking_error({}))
    expect(context()).toMatchObject({ state: 'DETECT_INTENT', cliente_endereco: null, cliente_zip: null })
  })

  it('the service says the client has no address on file: the one in the session is dropped before asking again', async () => {
    const { services, say, context } = chat(customer({
      state: 'CONFIRM_SUMMARY', service_type: 'regular', duration_minutes: 120, selected_date: '2026-12-14', selected_time: '14:00',
    }))
    services.createAppointment.mockResolvedValue({ status: 'missing_address' })

    expect(await say('yes')).toBe(REPLIES.need_address({}))
    expect(context()).toMatchObject({ state: 'NEW_CUSTOMER_ADDRESS', cliente_endereco: null, cliente_zip: null })
  })
})

describe('"no, it is <new address>" at the address question', () => {
  const CORRECTION = "no, it's 55 Oak St, Fort Mill SC 29708"

  it('the address in the correction is used: checked, saved, and the ZIP follows it', async () => {
    const { services, llm, say, context } = chat(customer({ state: 'CONFIRM_ADDRESS', cliente_zip: '28202' }))
    addresses(llm, { [CORRECTION]: [NEW_ADDRESS, '29708'] })

    expect(await say(CORRECTION)).toBe(REPLIES.ask_service_type({})) // not "could you send the address"
    expect(services.checkZipCoverage).toHaveBeenCalledWith('29708')
    expect(services.updateLead).toHaveBeenCalledWith('client-001', { endereco_completo: NEW_ADDRESS, zip_code: '29708' })
    expect(context()).toMatchObject({ cliente_endereco: NEW_ADDRESS, cliente_zip: '29708' })
    expect(leadEvents()).toHaveLength(0) // an address update is not a new lead
  })

  it('a new address with no ZIP: the ZIP is asked, nothing is saved, and the old ZIP is not put on the new address', async () => {
    const { services, llm, say, context } = chat(customer({ state: 'CONFIRM_ADDRESS' }))
    addresses(llm, { 'no, it is 55 Oak St in Fort Mill': ['55 Oak St, Fort Mill', null] })

    expect(await say('no, it is 55 Oak St in Fort Mill')).toBe(REPLIES.ask_zip({ address: '55 Oak St, Fort Mill' }))
    expect(services.updateLead).not.toHaveBeenCalled()
    expect(services.checkZipCoverage).not.toHaveBeenCalled()
    expect(context()).toMatchObject({ state: 'NEW_CUSTOMER_ADDRESS', cliente_endereco: null })
  })

  it('a new address in an area we do not cover is refused like a first address, and not saved', async () => {
    const { services, llm, say, context } = chat(customer({ state: 'CONFIRM_ADDRESS' }))
    addresses(llm, { 'no, 9 Far Away Rd, Asheville NC 28801': [UNCOVERED, '28801'] })
    services.checkZipCoverage.mockResolvedValue({ covered: false, area_name: null, additional_fee: 0 })

    expect(await say('no, 9 Far Away Rd, Asheville NC 28801')).toBe(REPLIES.zip_not_covered({ name: 'Jane Doe', cities: ['Charlotte NC', 'Fort Mill SC'] }))
    expect(services.updateLead).not.toHaveBeenCalled()
    expect(context()).toMatchObject({ state: 'DONE', cliente_endereco: null, cliente_zip: null })
  })

  it('a plain "no" is not sent to the model as an address', async () => {
    const { llm, say } = chat(customer({ state: 'CONFIRM_ADDRESS' }))
    expect(await say('no')).toBe(REPLIES.ask_address_again({}))
    expect(llm.extract).not.toHaveBeenCalled()
  })
})

describe('the ZIP alone, in reply to "I still need the ZIP code"', () => {
  it.each(['29708', "it's 29708", 'ZIP is 29708.', '29708-1234'])('"%s" completes the address already given', async zip => {
    const { services, llm, say, context } = chat(newLead())
    addresses(llm, { '123 Main St, Fort Mill': ['123 Main St, Fort Mill', null] })
    services.createLead.mockResolvedValue({ status: 'created', client_id: 'lead-1', client_name: 'John Smith', message: '' })

    expect(await say('123 Main St, Fort Mill')).toBe(REPLIES.ask_zip({ address: '123 Main St, Fort Mill' }))
    ;(llm.extract as jest.Mock).mockClear()
    expect(await say(zip)).toBe(REPLIES.ask_service_type({}))
    expect(llm.extract).not.toHaveBeenCalled() // read by code
    expect(services.checkZipCoverage).toHaveBeenCalledWith('29708')
    expect(services.createLead).toHaveBeenCalledWith(expect.objectContaining({ address: '123 Main St, Fort Mill 29708', zip_code: '29708' }))
    expect(context()).toMatchObject({ cliente_endereco: '123 Main St, Fort Mill 29708', cliente_zip: '29708', address_awaiting_zip: null })
  })

  it.each([
    ['as zip_code', { address: '123 Main St, Charlotte, NC', zip_code: '28202' }],
    ['inside the address', { address: '123 Main St, Charlotte, NC 28202', zip_code: null }],
  ])('a ZIP the customer did not type (the model gave it %s) is not used: Carol asks for it', async (_how, extracted) => {
    const { services, llm, say, context } = chat(newLead())
    ;(llm.extract as jest.Mock).mockImplementation(async (kind: string) => (kind === 'address' ? extracted : null))
    services.createLead.mockResolvedValue({ status: 'created', client_id: 'lead-1', client_name: 'John Smith', message: '' })

    expect(await say('123 Main St, Charlotte')).toBe(REPLIES.ask_zip({ address: '123 Main St, Charlotte, NC' }))
    expect(services.checkZipCoverage).not.toHaveBeenCalled()
    expect(services.createLead).not.toHaveBeenCalled()
    expect(context()).toMatchObject({ state: 'NEW_CUSTOMER_ADDRESS', cliente_zip: null, address_awaiting_zip: '123 Main St, Charlotte, NC' })
    expect(JSON.stringify(context())).not.toContain('28202')

    await say('28277') // the one the customer types is the one checked and stored
    expect(services.checkZipCoverage).toHaveBeenCalledWith('28277')
    expect(services.createLead).toHaveBeenCalledWith(expect.objectContaining({ address: '123 Main St, Charlotte, NC 28277', zip_code: '28277' }))
  })

  it('a ZIP with no address waiting for one is not an address', async () => {
    const { services, say } = chat(newLead())
    expect(await say('29708')).toBe(REPLIES.ask_address_again({}))
    expect(services.createLead).not.toHaveBeenCalled()
  })

  it('a full address in reply replaces the one that was waiting', async () => {
    const { services, llm, say } = chat(newLead())
    addresses(llm, { '123 Main St, Fort Mill': ['123 Main St, Fort Mill', null], [NEW_ADDRESS]: [NEW_ADDRESS, '29708'] })
    services.createLead.mockResolvedValue({ status: 'created', client_id: 'lead-1', client_name: 'John Smith', message: '' })

    await say('123 Main St, Fort Mill')
    await say(NEW_ADDRESS)
    expect(services.createLead).toHaveBeenCalledWith(expect.objectContaining({ address: NEW_ADDRESS, zip_code: '29708' }))
  })
})

describe('pet and allergy info before there is a client row', () => {
  /** Identified by phone only: the lead could not be created (or the chat ended before it was). */
  const noRow = (o: Partial<SessionContext> = {}) => makeContext({ state: 'DETECT_INTENT', cliente_nome: 'John Smith', cliente_telefone: '7045551234', ...o })

  it('is kept in the session, and Carol does not say it failed nor that it was saved', async () => {
    const { services, llm, say, context } = chat(noRow())
    llm.classifyIntent.mockResolvedValue('pet_info')
    await say('I have pets')
    expect(await say('two dogs, friendly')).toBe(REPLIES.info_noted({}))
    llm.classifyIntent.mockResolvedValue('allergy_info')
    await say('and an allergy')
    expect(await say('bleach')).toBe(REPLIES.info_noted({}))

    expect(context().pending_lead_info).toEqual({ pets: 'two dogs, friendly', allergy: 'bleach' })
    expect(services.appendPetDetails).not.toHaveBeenCalled()
    expect(services.appendLeadNote).not.toHaveBeenCalled()
  })

  it('is written when the lead row is created: pets to the pet fields, the allergy added to the notes', async () => {
    const { services, llm, say, context } = chat(newLead({ pending_lead_info: { pets: 'two dogs, friendly', allergy: 'bleach' } }))
    addresses(llm, { [NEW_ADDRESS]: [NEW_ADDRESS, '29708'] })
    services.createLead.mockResolvedValue({ status: 'created', client_id: 'lead-1', client_name: 'John Smith', message: '' })
    services.appendPetDetails.mockResolvedValue({ status: 'updated', client_id: 'lead-1', updated_fields: ['tem_pets', 'pets_detalhes'] })
    services.appendLeadNote.mockResolvedValue({ status: 'updated', client_id: 'lead-1', updated_fields: ['notas'] })

    expect(await say(NEW_ADDRESS)).toBe(REPLIES.ask_service_type({}))
    expect(services.appendPetDetails).toHaveBeenCalledWith('lead-1', 'two dogs, friendly')
    expect(services.appendLeadNote).toHaveBeenCalledWith('lead-1', 'Allergy: bleach')
    expect(context()).toMatchObject({ cliente_id: 'lead-1', pending_lead_info: null, pets_info: 'two dogs, friendly', allergy_info: 'bleach' })
  })

  it('what could not be written stays pending, and the lead is created all the same', async () => {
    const { services, llm, say, context } = chat(newLead({ pending_lead_info: { pets: 'a cat', allergy: 'bleach' } }))
    addresses(llm, { [NEW_ADDRESS]: [NEW_ADDRESS, '29708'] })
    services.createLead.mockResolvedValue({ status: 'created', client_id: 'lead-1', client_name: 'John Smith', message: '' })
    services.appendPetDetails.mockRejectedValue(new Error('network'))
    services.appendLeadNote.mockResolvedValue({ status: 'updated', client_id: 'lead-1', updated_fields: ['notas'] })

    expect(await say(NEW_ADDRESS)).toBe(REPLIES.ask_service_type({}))
    expect(context()).toMatchObject({ cliente_id: 'lead-1', pending_lead_info: { pets: 'a cat' }, allergy_info: 'bleach' })
  })

  it('the waitlist lead of an uncovered ZIP is this session\'s own client: pet info given next is saved to it', async () => {
    const { services, llm, say, context } = chat(newLead())
    addresses(llm, { [UNCOVERED]: [UNCOVERED, '28801'] })
    services.checkZipCoverage.mockResolvedValue({ covered: false, area_name: null, additional_fee: 0 })
    services.createLead.mockResolvedValue({ status: 'created', client_id: 'lead-9', client_name: 'John Smith', message: '' })
    services.appendPetDetails.mockResolvedValue({ status: 'updated', client_id: 'lead-9', updated_fields: ['tem_pets', 'pets_detalhes'] })

    await say(UNCOVERED)
    expect(context().cliente_id).toBe('lead-9')
    llm.classifyIntent.mockResolvedValue('pet_info')
    await say('by the way I have pets')
    expect(await say('one cat')).toBe(REPLIES.pet_info_saved({}))
    expect(services.appendPetDetails).toHaveBeenCalledWith('lead-9', 'one cat')
  })

  it('a waitlist request for a number that already has an account does not open that account', async () => {
    const { services, llm, say, context } = chat(newLead())
    addresses(llm, { [UNCOVERED]: [UNCOVERED, '28801'] })
    services.checkZipCoverage.mockResolvedValue({ covered: false, area_name: null, additional_fee: 0 })
    services.createLead.mockResolvedValue({ status: 'existing', client_id: 'someone-else', client_name: 'Ann Lee', message: '' })

    await say(UNCOVERED)
    expect(context().cliente_id).toBeNull()
    expect(leadEvents()).toHaveLength(0)
  })

  it('is written to the waitlist lead too, when that is the row this chat creates', async () => {
    const { services, llm, say, context } = chat(newLead({ pending_lead_info: { pets: 'one cat' } }))
    addresses(llm, { [UNCOVERED]: [UNCOVERED, '28801'] })
    services.checkZipCoverage.mockResolvedValue({ covered: false, area_name: null, additional_fee: 0 })
    services.createLead.mockResolvedValue({ status: 'created', client_id: 'lead-9', client_name: 'John Smith', message: '' })
    services.appendPetDetails.mockResolvedValue({ status: 'updated', client_id: 'lead-9', updated_fields: ['tem_pets', 'pets_detalhes'] })

    await say(UNCOVERED)
    expect(services.appendPetDetails).toHaveBeenCalledWith('lead-9', 'one cat')
    expect(context()).toMatchObject({ cliente_id: 'lead-9', pending_lead_info: null, pets_info: 'one cat' })
  })
})

describe('the Lead conversion', () => {
  it('fires once when the lead is created, and travels to the browser once', async () => {
    const { services, llm, say, context } = chat(newLead())
    addresses(llm, { [NEW_ADDRESS]: [NEW_ADDRESS, '29708'] })
    services.createLead.mockResolvedValue({ status: 'created', client_id: 'lead-1', client_name: 'John Smith', message: '' })

    await say(NEW_ADDRESS)
    expect(leadEvents()).toHaveLength(1)
    expect(context().cliente_id).toBe('lead-1')
  })

  it('does not fire when a returning customer saves a new address', async () => {
    const { services, llm, say } = chat(customer({ state: 'CONFIRM_ADDRESS' }))
    addresses(llm, { [NEW_ADDRESS]: [NEW_ADDRESS, '29708'] })

    await say('no')
    await say(NEW_ADDRESS)
    expect(services.updateLead).toHaveBeenCalledTimes(1) // the address was saved
    expect(leadEvents()).toHaveLength(0)
  })

  it('fires once for a waitlist lead too', async () => {
    const { services, llm, say } = chat(newLead())
    addresses(llm, { [UNCOVERED]: [UNCOVERED, '28801'] })
    services.checkZipCoverage.mockResolvedValue({ covered: false, area_name: null, additional_fee: 0 })
    services.createLead.mockResolvedValue({ status: 'created', client_id: 'lead-9', client_name: 'John Smith', message: '' })

    await say(UNCOVERED)
    expect(leadEvents()).toHaveLength(1)
  })
})

describe('logs carry ids and error codes only', () => {
  const logged = (spies: jest.SpyInstance[]) => JSON.stringify(spies.flatMap(s => s.mock.calls))
  const spyOnLogger = () => (['debug', 'info', 'warn', 'error'] as const).map(m => jest.spyOn(logger, m).mockImplementation(() => undefined))
  afterEach(() => jest.restoreAllMocks())

  it('the engine does not log what the customer typed', async () => {
    const spies = spyOnLogger()
    const { say } = chat(customer())
    await say('my neighbour Purple Elephant said you are good')
    expect(spies[1]).toHaveBeenCalled()
    expect(logged(spies)).not.toMatch(/Purple|Elephant|neighbour/)
  })

  it('a handler that throws is logged by its error name, not by a message that may quote a row', async () => {
    const spies = spyOnLogger()
    const { services, say } = chat(makeContext({ state: 'CONFIRM_PHONE', cliente_telefone: '7045551234' }))
    services.findCustomerByPhone.mockRejectedValue(new Error('Failing row contains (John Smith, 7045551234, 9 Oak Ave)'))

    await say('yes')
    expect(spies[3]).toHaveBeenCalledWith('Silent handler threw an error', expect.objectContaining({ state: 'LOOKUP_CUSTOMER', error: 'Error' }))
    expect(logged(spies)).not.toMatch(/John|7045551234|Oak Ave/)
  })

  it('a note that cannot be saved is logged without the note or the error text', async () => {
    const spies = spyOnLogger()
    const { services, say } = chat(customer({ state: 'SAVE_ALLERGY_INFO' }))
    services.appendLeadNote.mockRejectedValue(new Error('Failing row contains (Jane Doe, bleach)'))

    await say('bleach')
    expect(spies[3]).toHaveBeenCalled()
    expect(logged(spies)).not.toMatch(/Jane|bleach/)
  })
})

describe('updateLead that writes nothing', () => {
  it.each(['no_changes', 'not_found'] as const)('%s on an info update: Carol says it was not saved', async status => {
    const { services, llm, say } = chat(customer({ state: 'UPDATE_CLIENT_INFO', update_request: 'my email is jane@example.com' }), {
      client_update: { updates: { email: 'jane@example.com' } },
    })
    services.updateLead.mockResolvedValue({ status, client_id: 'client-001', updated_fields: [] })
    llm.classifyIntent.mockResolvedValue('unknown')

    expect(await say('my email is jane@example.com')).toBe(REPLIES.update_failed({}))
  })
})

describe('"Want me to schedule it?" after a price question', () => {
  async function asked(initial: SessionContext) {
    const c = chat(initial)
    c.llm.classifyIntent.mockResolvedValue('price_inquiry')
    expect(await c.say('how much is a deep cleaning?')).toBe(REPLIES.deflect_price({}))
    expect(c.context()).toMatchObject({ state: 'DETECT_INTENT', schedule_offered: true })
    c.llm.classifyIntent.mockClear()
    c.llm.classifyIntent.mockResolvedValue('unknown')
    return c
  }

  it.each(['yes', 'yes please', 'sure', 'ok'])('"%s" starts the booking, read by code', async yes => {
    const { llm, say, context } = await asked(customer())
    expect(await say(yes)).toBe(REPLIES.confirm_address({ address: OLD_ADDRESS }))
    expect(context()).toMatchObject({ state: 'CONFIRM_ADDRESS', schedule_offered: false })
    expect(llm.classifyIntent).not.toHaveBeenCalled()
  })

  it('a yes from a customer with no address on file starts the booking at the service question', async () => {
    const { say, context } = await asked(customer({ cliente_endereco: null, cliente_zip: null }))
    expect(await say('yes')).toBe(REPLIES.ask_service_type({}))
    expect(context().schedule_offered).toBe(false)
  })

  it('"no" gets "anything else?", and nothing is started', async () => {
    const { llm, say, context } = await asked(customer())
    expect(await say('no thanks')).toBe(REPLIES.anything_else({}))
    expect(context()).toMatchObject({ state: 'DETECT_INTENT', schedule_offered: false })
    expect(llm.classifyIntent).not.toHaveBeenCalled()
  })

  it('anything else is classified as usual, and a later "yes" is no longer an answer to the offer', async () => {
    const { llm, say, context } = await asked(customer())
    llm.classifyIntent.mockResolvedValue('cancel')
    await say('actually I want to cancel my visit')
    expect(llm.classifyIntent).toHaveBeenCalledTimes(1)
    expect(context().schedule_offered).toBe(false)
  })
})
