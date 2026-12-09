// lib/ai/state-machine/__tests__/flow-verify.test.ts
// An EXISTING account opens only with the 6-digit code texted to its phone. Real engine, handlers and logger;
// services mocked at the boundary: no SMS is ever sent here (`sendVerificationCode` is a mock).
//
//   CONFIRM_PHONE → (LOOKUP_CUSTOMER) found: only `pending_cliente_id` is kept, the code is texted → VERIFY_PHONE
//     → right code → the account is read → (RETURNING_CUSTOMER) → DETECT_INTENT
//     → 3 wrong codes, or no SMS → the call-back offer; the account stays closed for the rest of the session

import { REPLIES } from '@/lib/ai/replies'
import { CarolStateMachine, TECHNICAL_ISSUE } from '../engine'
import { handleCreateLead } from '../handlers/customer'
import { registerAllHandlers } from '../handlers/index'
import { formatPhone, hashVerificationCode } from '../validators'
import { buildMockLlm, buildMockServices, makeContext, startConversation, SMS_CODE } from './helpers'
import type { CarolState, SessionContext } from '../types'

jest.mock('@/lib/utils', () => ({ ...jest.requireActual('@/lib/utils'), todayNY: () => '2026-12-07' })) // a Monday
jest.mock('@/lib/services/evolutionService', () => ({ notifyAdmins: jest.fn(async () => undefined) }))
jest.mock('@/lib/tracking/server', () => ({
  fireServerConversion: jest.fn((input: { eventName: string; userData?: unknown; customData?: unknown }) => ({
    eventId: 'evt-1', eventName: input.eventName, userData: input.userData, customData: input.customData,
  })),
}))

const VISIT = { id: 'appt-1', date: '2026-12-14', time: '14:00', end_time: '16:00', status: 'agendado', service_type: 'regular' }
const found = (completed = true) => ({
  found: true as const, client_id: 'client-001',
  customer: {
    id: 'client-001', name: 'John Smith', phone: '7045551234', email: 'john@example.com',
    address: '123 Main St, Fort Mill, SC 29708', zip_code: '29708', city: 'Fort Mill', state: 'SC',
    status: 'ativo', has_pets: false, pets_details: null, notes: null, preferred_channel: null, has_completed_services: completed,
  },
  upcoming_appointments: [VISIT],
})
/** Nothing of the account may be read in a reply before the code. */
const ACCOUNT = /John|Smith|123 Main|29708|john@|December 14|client-001/
const WRONG = '654321'
const SCHEDULED = 'Done! Someone from our team will call you around 3:00 PM.'

function setup(sessionId = `verify-${Math.random()}`) {
  const services = buildMockServices()
  services.findCustomerByPhone.mockResolvedValue(found())
  services.getClientHistory.mockResolvedValue({
    client_id: 'client-001', appointments: [{ ...VISIT, value: 150 }], total_appointments: 1, total_spent: 0, is_returning: true,
  })
  services.scheduleCallback.mockResolvedValue({ status: 'scheduled', callback_id: 'cb-1', message: '' })
  const llm = buildMockLlm()
  return { sessionId, services, llm, ...startConversation(services, llm, sessionId) }
}

/** Up to the reply that follows "yes, that is my number". */
async function toCodeStep(say: (message: string) => Promise<string>): Promise<string> {
  await say('hi')
  await say('704-555-1234')
  return say('yes')
}

/** A session parked at `state` with a live code out and the account NOT opened. */
const waiting = (sessionId: string, state: CarolState, o: Partial<SessionContext> = {}) => makeContext({
  state, cliente_telefone: '7045551234', pending_cliente_id: 'client-001', session_id: sessionId,
  verify_code_hash: hashVerificationCode(SMS_CODE, sessionId), verify_expires_at: new Date(Date.now() + 600_000).toISOString(),
  verify_sends: 1, ...o,
})

function parked(state: CarolState, o: Partial<SessionContext> = {}) {
  const sessionId = `parked-${Math.random()}`
  const services = buildMockServices(waiting(sessionId, state, o))
  services.findCustomerByPhone.mockResolvedValue(found())
  services.scheduleCallback.mockResolvedValue({ status: 'scheduled', callback_id: 'cb-1', message: '' })
  const llm = buildMockLlm()
  return { sessionId, services, llm, ...startConversation(services, llm, sessionId) }
}

describe('an existing account opens only with the texted code', () => {
  it('does not reveal the name or appointments before the code', async () => {
    const { services, say, context, sessionId } = setup()

    const reply = await toCodeStep(say)
    expect(reply).toBe('I found an account with this number. I just texted a 6-digit code to it — please type the code here.')
    expect(reply).not.toMatch(ACCOUNT)
    expect(services.sendVerificationCode).toHaveBeenCalledTimes(1)
    expect(services.sendVerificationCode).toHaveBeenCalledWith('7045551234', sessionId)
    expect(services.getClientHistory).not.toHaveBeenCalled()
    // Only the pending id is kept: no cliente_id, name, address or visits
    expect(context()).toMatchObject({
      state: 'VERIFY_PHONE', pending_cliente_id: 'client-001', phone_verified: false, verify_attempts: 0, verify_sends: 1,
      cliente_id: null, cliente_nome: null, cliente_endereco: null, cliente_zip: null, cliente_email: null, appointments: null,
      is_returning: false,
    })
    expect(JSON.stringify(context())).not.toMatch(/John|Smith|123 Main|john@|appt-1/)
  })

  it('unlocks the account with the right code', async () => {
    const { services, say, context } = setup()
    await toCodeStep(say)

    expect(await say(SMS_CODE)).toBe(REPLIES.greet_returning({ name: 'John Smith' })) // (RETURNING_CUSTOMER) greets
    expect(context()).toMatchObject({
      state: 'DETECT_INTENT', previousState: 'RETURNING_CUSTOMER', phone_verified: true,
      cliente_id: 'client-001', cliente_nome: 'John Smith', cliente_endereco: '123 Main St, Fort Mill, SC 29708',
      cliente_zip: '29708', is_returning: true, appointments: [VISIT], verify_code_hash: null, verify_expires_at: null,
    })
    expect(services.findCustomerByPhone).toHaveBeenCalledTimes(2) // the lookup, then the read once the code is right
  })

  it.each([true, false])('opening the account forgets a reschedule left unfinished (completed services: %s)', async completed => {
    const { services, say, context } = parked('VERIFY_PHONE', { reschedule_from_id: 'appt-9' })
    services.findCustomerByPhone.mockResolvedValue(found(completed))

    await say(SMS_CODE)
    expect(context()).toMatchObject({ phone_verified: true, cliente_id: 'client-001', reschedule_from_id: null })
  })

  it.each(['123 456', '123-456', 'my code is 123456', '123456.'])('the code typed as "%s" is accepted', async typed => {
    const { say, context } = setup()
    await toCodeStep(say)
    expect(await say(typed)).toBe(REPLIES.greet_returning({ name: 'John Smith' }))
    expect(context().phone_verified).toBe(true)
  })

  it('a customer who never had a service (and has no visit ahead) goes to the first-visit explanation after the code', async () => {
    const { services, say, context } = setup()
    services.findCustomerByPhone.mockResolvedValue({ ...found(false), upcoming_appointments: [] })
    expect(await toCodeStep(say)).toBe(REPLIES.verify_code_sent({}))
    expect(await say(SMS_CODE)).toBe(REPLIES.explain_first_visit_returning({ name: 'John Smith' }))
    expect(context()).toMatchObject({
      state: 'COLLECT_VISIT_PREFERENCES', phone_verified: true, cliente_id: 'client-001', service_type: 'visit', duration_minutes: 60,
    })
  })

  // Carol announced "a free in-person visit": the summary shows that visit and that visit is written, whatever
  // cleaning the customer has in mind. What they wrote goes to the team with the visit.
  it('that customer books the free visit Carol announced, and what they wrote goes with it', async () => {
    const { services, llm, say, context } = setup()
    services.findCustomerByPhone.mockResolvedValue({ ...found(false), upcoming_appointments: [] })
    services.getAvailableSlots.mockResolvedValue({ date: '2026-12-16', slots: [{ time: '10:00', end_time: '11:00' }], total: 1 })
    services.createAppointment.mockResolvedValue({ status: 'created', appointment_id: 'appt-new' })
    ;(llm.extract as jest.Mock).mockImplementation(async (kind: string) =>
      kind === 'visit_preferences' ? { service_type: 'deep', extra_notes: 'has two dogs' } : null)
    await toCodeStep(say)
    await say(SMS_CODE)

    expect(await say('  deep, and I have two dogs ')).toBe(REPLIES.ask_date({}))
    expect(context()).toMatchObject({ service_type: 'visit', duration_minutes: 60 })
    await say('december 16')
    expect(await say('10am')).toContain('• Service: Free estimate visit (about 1 hour)\n')
    expect(services.getAvailableSlots).toHaveBeenCalledWith('2026-12-16', 60)

    expect(await say('yes')).toBe(
      "You're all set, John! Your visit is booked for Wednesday, December 16 at 10:00 AM. We'll text you a reminder before the visit.")
    expect(services.createAppointment).toHaveBeenCalledWith(expect.objectContaining({
      service_type: 'visit', duration: 60, notes: 'Customer wrote in the chat: deep, and I have two dogs',
    }))
    expect(context().notas_visita).toBeNull() // it went with that visit: a later booking does not carry it
  })

  it('offers a call back after 3 wrong codes', async () => {
    const { services, llm, say, context } = setup()
    const replies = [await toCodeStep(say)]

    replies.push(await say(WRONG))
    expect(replies.at(-1)).toBe(REPLIES.verify_wrong_code({}))
    replies.push(await say('what code?')) // no digits in it: not a guess, the code is asked again
    expect(replies.at(-1)).toBe(REPLIES.verify_ask_code({}))
    expect(context()).toMatchObject({ state: 'VERIFY_PHONE', verify_attempts: 1 })
    replies.push(await say('12345')) // digits that are not a 6-digit code: a guess
    expect(replies.at(-1)).toBe(REPLIES.verify_wrong_code({}))
    expect(context()).toMatchObject({ state: 'VERIFY_PHONE', verify_attempts: 2 })
    replies.push(await say('111111'))
    expect(replies.at(-1)).toBe(REPLIES.verify_failed({}))
    expect(context()).toMatchObject({
      state: 'ASK_CALLBACK_TIME', verify_attempts: 3, verify_code_hash: null,
      pending_cliente_id: 'client-001', phone_verified: false, cliente_id: null, cliente_nome: null,
    })

    // The right code now opens nothing, and it is not a yes to the call back either
    replies.push(await say(SMS_CODE))
    expect(replies.at(-1)).toBe(REPLIES.ask_intent({}))
    expect(services.scheduleCallback).not.toHaveBeenCalled()
    // The call back works, and does not say who the account belongs to
    llm.classifyIntent.mockResolvedValue('callback')
    replies.push(await say('please have someone call me'))
    expect(replies.at(-1)).toBe(REPLIES.ask_callback_time({}))
    replies.push(await say('3pm'))
    expect(replies.at(-1)).toBe(SCHEDULED)
    expect(services.scheduleCallback).toHaveBeenCalledWith(expect.objectContaining({ client_id: null, phone: '7045551234' }))

    // The account stays closed for the rest of the session
    llm.classifyIntent.mockResolvedValue('cancel')
    replies.push(await say('cancel my visit'))
    expect(replies.at(-1)).toBe(REPLIES.verify_failed({}))
    replies.push(await say('resend'))
    expect(context()).toMatchObject({ phone_verified: false, cliente_id: null })

    for (const reply of replies) expect(reply).not.toMatch(ACCOUNT)
    expect(services.sendVerificationCode).toHaveBeenCalledTimes(1)
    expect(services.getClientHistory).not.toHaveBeenCalled()
    expect(services.cancelAppointment).not.toHaveBeenCalled()
    expect(services.findCustomerByPhone).toHaveBeenCalledTimes(1)
  })

  it('offers a call back when the SMS cannot be sent', async () => {
    const { services, say, context } = setup()
    services.sendVerificationCode.mockResolvedValue({ sent: false })

    const reply = await toCodeStep(say)
    expect(reply).toBe(REPLIES.verify_unavailable({}))
    expect(reply).not.toMatch(ACCOUNT)
    expect(context()).toMatchObject({
      state: 'ASK_CALLBACK_TIME', pending_cliente_id: 'client-001', phone_verified: false, cliente_id: null, cliente_nome: null,
      verify_code_hash: null,
    })
    expect(await say('yes please')).toBe(REPLIES.ask_callback_time({}))
    expect(await say('3pm')).toBe(SCHEDULED)
    expect(services.getClientHistory).not.toHaveBeenCalled()
  })

  it('rejects an expired code', async () => {
    const { services, say, context, sessionId } = setup()
    services.sendVerificationCode.mockResolvedValueOnce({
      sent: true, codeHash: hashVerificationCode(SMS_CODE, sessionId), expiresAt: new Date(Date.now() - 1000).toISOString(),
    })
    await toCodeStep(say)

    expect(await say(SMS_CODE)).toBe(REPLIES.verify_expired({})) // the right digits, too late
    expect(REPLIES.verify_expired({})).toMatch(/expired/)
    expect(REPLIES.verify_expired({})).toMatch(/resend/)
    expect(context()).toMatchObject({ state: 'VERIFY_PHONE', verify_attempts: 0, phone_verified: false, cliente_id: null })

    // A new code opens the account
    expect(await say('resend')).toBe(REPLIES.verify_code_resent({}))
    expect(await say(SMS_CODE)).toBe(REPLIES.greet_returning({ name: 'John Smith' }))
  })

  it('an expiry that cannot be read is an expired code', async () => {
    const { say, context } = parked('VERIFY_PHONE', { verify_expires_at: 'soon' })
    expect(await say(SMS_CODE)).toBe(REPLIES.verify_expired({}))
    expect(context().phone_verified).toBe(false)
  })

  it('resend sends a new code and resets the attempts', async () => {
    const { services, say, context } = setup()
    await toCodeStep(say)
    await say(WRONG)
    await say(WRONG)
    expect(context().verify_attempts).toBe(2)

    expect(await say('can you send it again?')).toBe(REPLIES.verify_code_resent({}))
    expect(services.sendVerificationCode).toHaveBeenCalledTimes(2)
    expect(context()).toMatchObject({ state: 'VERIFY_PHONE', verify_attempts: 0, verify_sends: 2 })
    expect(await say(WRONG)).toBe(REPLIES.verify_wrong_code({})) // one wrong after the resend is not the third
    // A message with a code in it is the code, never a request for another one
    expect(await say(`the new code is ${SMS_CODE}`)).toBe(REPLIES.greet_returning({ name: 'John Smith' }))
    expect(services.sendVerificationCode).toHaveBeenCalledTimes(2)
  })

  it('a resend over the limit of 3 codes per session offers a call back', async () => {
    const { services, say, context } = setup()
    await toCodeStep(say)
    expect(await say('resend')).toBe(REPLIES.verify_code_resent({}))
    expect(await say('Resend')).toBe(REPLIES.verify_code_resent({}))
    expect(context().verify_sends).toBe(3)

    expect(await say('resend')).toBe(REPLIES.verify_unavailable({}))
    expect(services.sendVerificationCode).toHaveBeenCalledTimes(3) // the fourth is never sent
    expect(context()).toMatchObject({ state: 'ASK_CALLBACK_TIME', verify_code_hash: null, phone_verified: false, cliente_id: null })
    // The last code no longer opens anything, and it is not a yes to the call back
    expect(await say(SMS_CODE)).toBe(REPLIES.ask_intent({}))
    expect(context()).toMatchObject({ state: 'DETECT_INTENT', phone_verified: false, cliente_id: null })
    expect(services.scheduleCallback).not.toHaveBeenCalled()
  })

  it('a resend the service refuses (hourly limit for the phone, SMS down) offers a call back', async () => {
    const { services, say, context } = setup()
    await toCodeStep(say)
    services.sendVerificationCode.mockResolvedValue({ sent: false })
    expect(await say('send again')).toBe(REPLIES.verify_unavailable({}))
    expect(context()).toMatchObject({ state: 'ASK_CALLBACK_TIME', verify_code_hash: null, phone_verified: false })
  })

  it.each([
    "I didn't get it", "didn't receive", 'no text', 'new code', 'I did not receive the code', "didn't get the text", 'no text yet', 'No code.', 'I never got the text',
    'nothing came', 'send again', 'Can you send it again?', 'please resend the code', 're-send', 'new code please', 'I need a new code',
    'send me another code',
  ])('"%s" asks for a new code', async words => {
    const { services, say, context } = setup()
    await toCodeStep(say)
    expect(await say(words)).toBe(REPLIES.verify_code_resent({}))
    expect(services.sendVerificationCode).toHaveBeenCalledTimes(2)
    expect(context()).toMatchObject({ state: 'VERIFY_PHONE', verify_sends: 2, verify_attempts: 0 })
  })

  it.each(['send me the address again', 'what is this code for?', 'who is this', 'I did not get that, what do you mean?'])(
    '"%s" is neither a guess nor a resend: the code is asked again, no SMS, no attempt', async words => {
      const { services, say, context } = setup()
      await toCodeStep(say)
      expect(await say(words)).toBe(REPLIES.verify_ask_code({}))
      expect(services.sendVerificationCode).toHaveBeenCalledTimes(1)
      expect(context()).toMatchObject({ state: 'VERIFY_PHONE', verify_attempts: 0, verify_sends: 1 })
    })

  it('three messages with no digits end in the call-back offer, and the account is not locked by them', async () => {
    const { say, context } = setup()
    await toCodeStep(say)
    expect(await say('hello?')).toBe(REPLIES.verify_ask_code({}))
    expect(await say('what')).toBe(REPLIES.verify_ask_code({}))
    expect(await say('ok')).toBe(REPLIES.callback_offer({}))
    expect(context()).toMatchObject({ state: 'ASK_CALLBACK_TIME', verify_attempts: 0, phone_verified: false, cliente_id: null })
    expect(context().verify_code_hash).toEqual(expect.any(String))
  })

  it('another phone typed at the code step is a correction, not a guess: back to "is this your number?"', async () => {
    const { services, say, context } = setup()
    await toCodeStep(say)
    const reply = await say('that is not my number, use 704-555-9999')
    expect(reply).toBe(REPLIES.confirm_phone({ phone: formatPhone('7045559999') }))
    expect(reply).not.toMatch(ACCOUNT)
    expect(context()).toMatchObject({
      state: 'CONFIRM_PHONE', verify_attempts: 0, cliente_telefone: '7045559999', phone_verified: false, cliente_id: null,
    })

    // The new number is looked up like any other; the code texted to the first one opens nothing
    services.findCustomerByPhone.mockResolvedValue({ found: false })
    expect(await say('yes')).toBe(REPLIES.ask_name({}))
    expect(context()).toMatchObject({ pending_cliente_id: null, verify_code_hash: null, phone_verified: false })
  })

  it('the session number typed again costs no guess; with the code next to it, the code is read', async () => {
    const { say, context } = setup()
    await toCodeStep(say)
    expect(await say('my number is 704-555-1234')).toBe(REPLIES.verify_ask_code({}))
    expect(context()).toMatchObject({ state: 'VERIFY_PHONE', verify_attempts: 0, cliente_telefone: '7045551234' })
    expect(await say(`(704) 555-1234 and the code is ${SMS_CODE}`)).toBe(REPLIES.greet_returning({ name: 'John Smith' }))
  })

  it('a new number does not get around the limit of 3 codes per session', async () => {
    const { services, say, context } = parked('VERIFY_PHONE', { verify_sends: 3 })
    await say('wrong number, mine is 704-555-9999')
    expect(await say('yes')).toBe(REPLIES.verify_unavailable({})) // found as an account: it would need a fourth code
    expect(services.sendVerificationCode).not.toHaveBeenCalled()
    expect(context()).toMatchObject({ state: 'ASK_CALLBACK_TIME', phone_verified: false, cliente_id: null })
  })

  it('a lookup that fails is not "no such customer": nobody is onboarded as new, and the next message looks again', async () => {
    const { services, say, context } = setup()
    services.findCustomerByPhone.mockRejectedValueOnce(new Error('findCustomerByPhone failed'))
    const reply = await toCodeStep(say)
    expect(reply).toBe(TECHNICAL_ISSUE)
    expect(reply).not.toBe(REPLIES.ask_name({}))
    expect(context()).toMatchObject({ state: 'LOOKUP_CUSTOMER', cliente_id: null, pending_cliente_id: null })
    expect(services.createLead).not.toHaveBeenCalled()

    expect(await say('hello?')).toBe(REPLIES.verify_code_sent({})) // the read works now: the account is found, the code texted
    expect(context()).toMatchObject({ state: 'VERIFY_PHONE', pending_cliente_id: 'client-001' })
  })

  it('the account cannot be read after the right code: nothing is opened or closed, and the code works on the next try', async () => {
    const { services, say, context } = setup()
    await toCodeStep(say)
    services.findCustomerByPhone.mockRejectedValueOnce(new Error('findCustomerByPhone failed'))
    const reply = await say(SMS_CODE)
    expect(reply).toBe(TECHNICAL_ISSUE)
    expect(context()).toMatchObject({ state: 'VERIFY_PHONE', phone_verified: false, cliente_id: null, cliente_nome: null })
    expect(context().verify_code_hash).toEqual(expect.any(String))

    expect(await say(SMS_CODE)).toBe(REPLIES.greet_returning({ name: 'John Smith' }))
    expect(context()).toMatchObject({ phone_verified: true, cliente_id: 'client-001' })
  })

  it('the account changed hands between the code and the read: nothing is opened', async () => {
    const { services, say, context } = setup()
    await toCodeStep(say)
    services.findCustomerByPhone.mockResolvedValue({ ...found(), client_id: 'client-other' })
    const reply = await say(SMS_CODE)
    expect(reply).toBe(REPLIES.verify_failed({}))
    expect(reply).not.toMatch(ACCOUNT)
    expect(context()).toMatchObject({ state: 'ASK_CALLBACK_TIME', phone_verified: false, cliente_id: null, cliente_nome: null })
  })
})

describe('the wrong-code count when the session cannot be written', () => {
  const VERDICT = [REPLIES.verify_wrong_code({}), REPLIES.verify_failed({}), REPLIES.verify_expired({})]
  const down = () => Promise.reject(Object.assign(new Error('invalid byte sequence'), { code: '22P05' }))

  /** At the code step, with the working write kept so a test can break it and put it back. */
  async function atCodeStep() {
    const s = setup()
    await toCodeStep(s.say)
    const write = s.services.updateSession.getMockImplementation() as (id: string, ctx: SessionContext) => Promise<void>
    return { ...s, write, stored: () => s.services.getSession(s.sessionId) }
  }

  it('a wrong code gives no verdict while the write fails; the count is stored before the first verdict', async () => {
    const { services, say, write, stored } = await atCodeStep()

    services.updateSession.mockImplementation(down)
    for (const guess of [WRONG, '111111', '222222', '333333', '444444']) {
      const reply = await say(guess)
      expect(reply).toBe(TECHNICAL_ISSUE)
      expect(VERDICT).not.toContain(reply)
    }
    // Nothing was learned from those five, so none of them is owed to the count; the first verdict is counted
    expect(await stored()).toMatchObject({ state: 'VERIFY_PHONE', verify_attempts: 0, phone_verified: false })
    services.updateSession.mockImplementation(write)
    expect(await say(WRONG)).toBe(REPLIES.verify_wrong_code({}))
    expect(await stored()).toMatchObject({ state: 'VERIFY_PHONE', verify_attempts: 1, phone_verified: false, cliente_id: null })
  })

  it('the count is written before the compare: a verdict whose turn is then lost is still counted', async () => {
    const { services, say, write, stored } = await atCodeStep()

    services.updateSession.mockImplementationOnce(write).mockImplementationOnce(down) // the count is saved, the turn is not
    expect(await say(WRONG)).toBe(REPLIES.verify_wrong_code({}))
    expect(await stored()).toMatchObject({ verify_attempts: 1, state: 'VERIFY_PHONE' })
    services.updateSession.mockImplementationOnce(write).mockImplementationOnce(down)
    expect(await say(WRONG)).toBe(REPLIES.verify_wrong_code({}))
    expect(await stored()).toMatchObject({ verify_attempts: 2 })
    // The third verdict locks; its turn is lost too, so the stored row still has the hash — and opens nothing
    services.updateSession.mockImplementationOnce(write).mockImplementationOnce(down)
    expect(await say(WRONG)).toBe(REPLIES.verify_failed({}))
    expect(await stored()).toMatchObject({ verify_attempts: 3 })
    expect((await stored()).verify_code_hash).toEqual(expect.any(String))
    expect(await say(SMS_CODE)).toBe(REPLIES.verify_failed({}))
    expect((await stored()).phone_verified).toBe(false)
    expect(services.findCustomerByPhone).toHaveBeenCalledTimes(1) // the lookup only: the account was never read
  })

  it('the right code under a failing write returns no account data', async () => {
    const { services, turn, write, stored, say } = await atCodeStep()

    services.updateSession.mockImplementation(down)
    const result = await turn(SMS_CODE)
    expect(result.response).toBe(TECHNICAL_ISSUE)
    expect(JSON.stringify(result)).not.toMatch(ACCOUNT)
    expect(result.cliente_id).toBeUndefined()
    expect(services.findCustomerByPhone).toHaveBeenCalledTimes(1) // not even read
    expect(await stored()).toMatchObject({ phone_verified: false, cliente_id: null })

    services.updateSession.mockImplementation(write)
    expect(await say(SMS_CODE)).toBe(REPLIES.greet_returning({ name: 'John Smith' }))
  })

  it('the right code whose turn cannot be saved: no welcome, no account data, the session is not verified', async () => {
    const { services, turn, write, stored, say } = await atCodeStep()

    services.updateSession.mockImplementationOnce(write).mockImplementationOnce(down)
    const result = await turn(SMS_CODE)
    expect(result.response).toBe(TECHNICAL_ISSUE)
    expect(JSON.stringify(result)).not.toMatch(ACCOUNT)
    expect(result.cliente_id).toBeUndefined()
    expect(result.state).toBe('VERIFY_PHONE')
    expect(result.metrics.extractedData).toEqual({})
    expect(await stored()).toMatchObject({ state: 'VERIFY_PHONE', phone_verified: false, cliente_id: null, cliente_nome: null, verify_attempts: 1 })
    const assistant = (services.saveMessage as jest.Mock).mock.calls.filter(c => c[1] === 'assistant').at(-1)
    expect(assistant?.[2]).toBe(TECHNICAL_ISSUE) // the transcript does not keep the welcome either

    // The code still works on the next try
    expect(await say(SMS_CODE)).toBe(REPLIES.greet_returning({ name: 'John Smith' }))
    expect(await stored()).toMatchObject({ phone_verified: true, verify_attempts: 0 })
  })
})

describe('an identity that is old or was never verified is dropped when the session is loaded', () => {
  const HOURS = 3_600_000
  const ago = (hours: number) => new Date(Date.now() - hours * HOURS).toISOString()
  const ACCOUNT_IN_SESSION: Partial<SessionContext> = {
    is_returning: true, cliente_id: 'client-001', cliente_nome: 'John Smith', cliente_telefone: '7045551234',
    cliente_endereco: '123 Main St, Fort Mill, SC 29708', cliente_zip: '29708', appointments: [VISIT], target_appointment_id: 'appt-1',
  }
  function session(context: Partial<SessionContext>) {
    const sessionId = `load-${Math.random()}`
    const services = buildMockServices(makeContext({ session_id: sessionId, ...context }))
    services.getClientHistory.mockResolvedValue({
      client_id: 'client-001', appointments: [{ ...VISIT, value: 150 }], total_appointments: 1, total_spent: 0, is_returning: true,
    })
    services.cancelAppointment.mockResolvedValue({ status: 'cancelled' })
    const llm = buildMockLlm()
    llm.classifyIntent.mockResolvedValue('cancel')
    return { services, llm, ...startConversation(services, llm, sessionId) }
  }
  const restarted = (context: SessionContext) => expect(context).toMatchObject({
    state: 'COLLECT_PHONE', cliente_id: null, cliente_nome: null, cliente_telefone: null, cliente_endereco: null,
    appointments: null, is_returning: false, phone_verified: false, target_appointment_id: null,
  })

  it.each<CarolState>(['DETECT_INTENT', 'SHOW_APPOINTMENTS', 'CONFIRM_CANCEL', 'CANCEL_APPOINTMENT'])(
    'a session identified before the code existed (returning, never verified) at %s restarts: no list, no cancel', async state => {
      const { services, say, context } = session({ ...ACCOUNT_IN_SESSION, state, intent_flow: 'cancel', _last_activity: ago(1) })

      const reply = await say('yes, cancel my visit')
      expect(reply).toBe(REPLIES.ask_phone_retry({}))
      expect(reply).not.toMatch(ACCOUNT)
      restarted(context())
      expect(services.getClientHistory).not.toHaveBeenCalled()
      expect(services.cancelAppointment).not.toHaveBeenCalled()
    })

  it('a verified session idle for 25 hours restarts', async () => {
    const { services, say, context } = session({ ...ACCOUNT_IN_SESSION, state: 'DETECT_INTENT', phone_verified: true, _last_activity: ago(25) })
    expect(await say('cancel my visit')).toBe(REPLIES.ask_phone_retry({}))
    restarted(context())
    expect(services.getClientHistory).not.toHaveBeenCalled()
  })

  it('a verified session used an hour ago keeps working', async () => {
    const { say, context } = session({ ...ACCOUNT_IN_SESSION, state: 'DETECT_INTENT', phone_verified: true, _last_activity: ago(1) })
    expect(await say('cancel my visit')).toContain('Here are your upcoming visits:')
    expect(context()).toMatchObject({ cliente_id: 'client-001', phone_verified: true })
  })

  it('a lead created in the chat keeps its session for a day, not longer', async () => {
    const lead: Partial<SessionContext> = { state: 'DETECT_INTENT', cliente_id: 'lead-1', cliente_nome: 'Mary Jones', cliente_telefone: '7045550000' }
    const fresh = session({ ...lead, _last_activity: ago(1) })
    expect(await fresh.say('cancel my visit')).toContain('Here are your upcoming visits:')
    expect(fresh.context().cliente_id).toBe('lead-1')

    const old = session({ ...lead, _last_activity: ago(25) })
    expect(await old.say('cancel my visit')).toBe(REPLIES.ask_phone_retry({}))
    restarted(old.context())
    expect(old.services.getClientHistory).not.toHaveBeenCalled()
  })

  it('a last-activity time that cannot be read counts as old', async () => {
    const { say, context } = session({ ...ACCOUNT_IN_SESSION, state: 'DETECT_INTENT', phone_verified: true, _last_activity: 'yesterday' })
    expect(await say('cancel my visit')).toBe(REPLIES.ask_phone_retry({}))
    restarted(context())
  })

  it('an identified session with no last-activity time at all (saved before the time was kept) restarts', async () => {
    const { services, say, context } = session({
      state: 'DETECT_INTENT', cliente_id: 'lead-1', cliente_nome: 'Mary Jones', cliente_telefone: '7045550000', _last_activity: undefined,
    })
    expect(await say('cancel my visit')).toBe(REPLIES.ask_phone_retry({}))
    restarted(context())
    expect(services.getClientHistory).not.toHaveBeenCalled()
  })

  it.each([undefined, 'yesterday'])('a session that identifies nobody is left alone when its last-activity time is %s', async stamp => {
    const { services, say, context } = session({ state: 'CONFIRM_PHONE', cliente_telefone: '7045550000', _last_activity: stamp })
    services.findCustomerByPhone.mockResolvedValue({ found: false })
    expect(await say('yes')).toBe(REPLIES.ask_name({}))
    expect(context()).toMatchObject({ state: 'NEW_CUSTOMER_NAME', cliente_telefone: '7045550000' })
  })

  it('a session waiting for its code is not dropped: the code step goes on', async () => {
    const { say, context } = parked('VERIFY_PHONE', { _last_activity: ago(1) })
    expect(await say(SMS_CODE)).toBe(REPLIES.greet_returning({ name: 'John Smith' }))
    expect(context().phone_verified).toBe(true)
  })
})

describe('engine guard', () => {
  const FORCED: Partial<SessionContext> = {
    // What an attacker would need in the session; none of it gets a handler to run
    cliente_id: 'client-001', cliente_nome: 'John Smith', is_returning: true, target_appointment_id: 'appt-1',
    appointments: [VISIT], selected_date: '2026-12-14', selected_time: '14:00', cliente_endereco: '123 Main St', intent_flow: 'cancel',
  }

  it.each<CarolState>([
    'CANCEL_APPOINTMENT', 'CONFIRM_CANCEL', 'SHOW_APPOINTMENTS', 'SELECT_APPOINTMENT', 'CONFIRM_RESCHEDULE',
    'RETURNING_CUSTOMER', 'DETECT_INTENT', 'CONFIRM_ADDRESS', 'CONFIRM_SUMMARY', 'CREATE_BOOKING', 'CREATE_LEAD',
    'UPDATE_CLIENT_INFO', 'SAVE_PET_INFO', 'SAVE_ALLERGY_INFO', 'NEW_CUSTOMER_NAME', 'NEW_CUSTOMER_ADDRESS', 'COLLECT_PREFERENCE',
  ])('a forced %s state without verification goes to VERIFY_PHONE', async state => {
    const { services, llm, say, context } = parked(state, FORCED)
    llm.classifyIntent.mockResolvedValue('cancel')

    expect(await say('yes')).toBe(REPLIES.verify_ask_code({})) // no digits: the code is asked for, nothing is counted
    expect(context()).toMatchObject({ state: 'VERIFY_PHONE', phone_verified: false, verify_attempts: 0 })
    expect(services.cancelAppointment).not.toHaveBeenCalled()
    expect(services.createAppointment).not.toHaveBeenCalled()
    expect(services.getClientHistory).not.toHaveBeenCalled()
    expect(services.updateLead).not.toHaveBeenCalled()
    expect(services.createLead).not.toHaveBeenCalled()
  })

  it('a silent hand-off into an account state stops at VERIFY_PHONE and costs no attempt', async () => {
    // DONE is open without the code; its handler hands "cancel my visit" silently to SHOW_APPOINTMENTS
    const { services, llm, say, context } = parked('DONE')
    llm.classifyIntent.mockResolvedValue('cancel')

    expect(await say('cancel my visit')).toBe(REPLIES.verify_ask_code({}))
    expect(context()).toMatchObject({ state: 'VERIFY_PHONE', verify_attempts: 0, phone_verified: false })
    expect(services.getClientHistory).not.toHaveBeenCalled()
    expect(await say(SMS_CODE)).toBe(REPLIES.greet_returning({ name: 'John Smith' }))
  })

  it('the call-back states stay open without the code', async () => {
    const { services, say } = parked('ASK_CALLBACK_TIME')
    expect(await say('yes')).toBe(REPLIES.ask_callback_time({}))
    expect(await say('3pm')).toBe(SCHEDULED)
    expect(services.scheduleCallback).toHaveBeenCalledTimes(1)
  })

  it('a session no code can open any more is not stuck on the offer: questions are answered, the account stays closed', async () => {
    // Three wrong codes, or no SMS: no hash is left. The customer declines the call back and asks something else.
    const { services, llm, say, context } = parked('ASK_CALLBACK_TIME', { verify_code_hash: null, verify_expires_at: null })
    services.getBusinessInfo.mockResolvedValue({ name: '', phone: '', email: '', hours: '', cities: ['Charlotte NC', 'Fort Mill SC'], faq: [] })
    llm.generateFaq.mockResolvedValue('We cover Charlotte NC and Fort Mill SC.')

    expect(await say('no thanks')).toBe(REPLIES.anything_else({}))
    llm.classifyIntent.mockResolvedValue('faq')
    expect(await say('what areas do you cover?')).toBe(`We cover Charlotte NC and Fort Mill SC.\n\n${REPLIES.anything_else({})}`)
    expect(context().state).toBe('DETECT_INTENT')

    // Anything of the account still gets the honest offer, and nothing of it is read
    for (const [intent, words] of [['cancel', 'cancel my visit'], ['schedule', 'book a cleaning'], ['update_info', 'change my address']]) {
      llm.classifyIntent.mockResolvedValue(intent)
      expect(await say(words)).toBe(REPLIES.verify_failed({}))
      expect(await say('no')).toBe(REPLIES.anything_else({}))
    }
    expect(context()).toMatchObject({ phone_verified: false, cliente_id: null, pending_cliente_id: 'client-001' })
    expect(services.scheduleCallback).not.toHaveBeenCalled()
    expect(services.getClientHistory).not.toHaveBeenCalled()
    expect(services.findCustomerByPhone).not.toHaveBeenCalled()
  })

  it('a verified session is not touched', async () => {
    const { services, llm, say } = parked('DETECT_INTENT', { ...FORCED, phone_verified: true })
    services.getClientHistory.mockResolvedValue({
      client_id: 'client-001', appointments: [{ ...VISIT, value: 150 }], total_appointments: 1, total_spent: 0, is_returning: true,
    })
    llm.classifyIntent.mockResolvedValue('cancel')
    expect(await say('cancel my visit')).toContain('Here are your upcoming visits:')
  })

  it('"change my phone number" in a verified session changes nothing: the phone is not edited in chat', async () => {
    const { services, llm, say, context } = parked('DETECT_INTENT', { ...FORCED, phone_verified: true })
    llm.classifyIntent.mockResolvedValue('update_info')
    ;(llm.extract as jest.Mock).mockImplementation(async (kind: string) =>
      kind === 'client_update' ? { updates: { phone: '7045559999' } } : null)

    expect(await say('change my phone number to 704-555-9999')).toBe(REPLIES.ask_update_details({}))
    expect(await say('my phone, to 704-555-9999')).toBe(REPLIES.ask_update_details({}))
    expect(await say('the phone number')).toBe(REPLIES.ask_intent({ name: 'John Smith' })) // third try: back to "how can I help"
    expect(services.updateLead).not.toHaveBeenCalled()
    expect(services.sendVerificationCode).not.toHaveBeenCalled()
    expect(context()).toMatchObject({ state: 'DETECT_INTENT', cliente_telefone: '7045551234', phone_verified: true })
  })
})

describe('new phone numbers', () => {
  it('new phone numbers skip verification', async () => {
    const { services, llm, say, context } = setup()
    services.findCustomerByPhone.mockResolvedValue({ found: false })
    ;(llm.extract as jest.Mock).mockImplementation(async (kind: string) => (kind === 'name' ? { name: 'Mary Jones' } : null))

    expect(await toCodeStep(say)).toBe(REPLIES.ask_name({}))
    expect(services.sendVerificationCode).not.toHaveBeenCalled()
    expect(context()).toMatchObject({ state: 'NEW_CUSTOMER_NAME', pending_cliente_id: null, phone_verified: false })
    // The guard is not active: the new-customer path goes on
    expect(await say('Mary Jones')).toBe(REPLIES.explain_first_visit({ name: 'Mary Jones' }))
    expect(context().state).toBe('NEW_CUSTOMER_ADDRESS')
  })

  it('a number that became an account while the chat was open: CREATE_LEAD asks for the code, nothing is written to it', async () => {
    const { services, llm, say, context } = setup()
    services.findCustomerByPhone.mockResolvedValueOnce({ found: false }) // not a customer at the lookup…
    services.checkZipCoverage.mockResolvedValue({ covered: true, area_name: 'Fort Mill', additional_fee: 0 })
    services.createLead.mockResolvedValue({ status: 'existing', client_id: 'client-001', client_name: 'John Smith', message: '' }) // …but one now
    ;(llm.extract as jest.Mock).mockImplementation(async (kind: string) =>
      kind === 'name' ? { name: 'Mallory' } : kind === 'address' ? { address: '9 Oak Ave, Charlotte, NC 28202', zip_code: '28202' } : null)

    await toCodeStep(say)
    await say('Mallory')
    const reply = await say('9 Oak Ave, Charlotte, NC 28202')
    expect(reply).toBe(REPLIES.verify_code_sent({}))
    expect(reply).not.toMatch(ACCOUNT)
    expect(services.updateLead).not.toHaveBeenCalled()
    expect(context()).toMatchObject({ state: 'VERIFY_PHONE', pending_cliente_id: 'client-001', cliente_id: null, phone_verified: false })
  })

  it('an existing number, then a number that has no account: the waiting code is forgotten and onboarding goes on', async () => {
    // Back at the phone step with the first number's code still out (a call back asked for, a new greeting, …)
    const { services, say, context } = parked('COLLECT_PHONE', { cliente_telefone: null, verify_attempts: 2 })
    services.findCustomerByPhone.mockResolvedValue({ found: false })

    await say('704-555-9999')
    expect(await say('yes')).toBe(REPLIES.ask_name({}))
    expect(context()).toMatchObject({
      state: 'NEW_CUSTOMER_NAME', cliente_telefone: '7045559999', pending_cliente_id: null,
      verify_code_hash: null, verify_expires_at: null, verify_attempts: 0, phone_verified: false, cliente_id: null,
    })

    // The next turn is the name step, not the code step
    const reply = await say('Mary Jones')
    expect([REPLIES.verify_ask_code({}), REPLIES.verify_wrong_code({}), REPLIES.verify_failed({})]).not.toContain(reply)
    expect(context().state).not.toBe('VERIFY_PHONE')
    expect(context().previousState).toBe('NEW_CUSTOMER_NAME')
    expect(services.sendVerificationCode).not.toHaveBeenCalled()
  })

  it('a verified session never adopts a different existing account at CREATE_LEAD: back to the lookup and the code', async () => {
    const services = buildMockServices()
    services.createLead.mockResolvedValue({ status: 'existing', client_id: 'client-B', client_name: 'Other Person', message: '' })
    const result = await handleCreateLead('', makeContext({
      state: 'CREATE_LEAD', cliente_id: 'client-A', phone_verified: true, is_returning: true, cliente_nome: 'John Smith',
      cliente_telefone: '7045551234', cliente_endereco: '9 Oak Ave, Charlotte, NC 28202', cliente_zip: '28202',
    }), services, buildMockLlm())
    expect(result).toMatchObject({ nextState: 'LOOKUP_CUSTOMER', response: '', silent: true })
    expect(result.contextUpdates?.cliente_id).toBeUndefined()
    expect(services.updateLead).not.toHaveBeenCalled()
  })
})

describe('what leaves the server', () => {
  it('the hash, the expiry and the pending id are in the stored session only: never in the turn result that is logged and returned', async () => {
    const sessionId = `leak-${Math.random()}`
    const services = buildMockServices()
    services.findCustomerByPhone.mockResolvedValue(found())
    const engine = new CarolStateMachine(services, buildMockLlm())
    registerAllHandlers(engine)
    const hash = hashVerificationCode(SMS_CODE, sessionId)

    await engine.process('hi', sessionId)
    await engine.process('704-555-1234', sessionId)
    const sent = await engine.process('yes', sessionId)
    const wrong = await engine.process(WRONG, sessionId)
    const resent = await engine.process('resend', sessionId)

    const stored = (services.updateSession as jest.Mock).mock.calls.at(-1)?.[1] as SessionContext
    expect(stored).toMatchObject({ verify_code_hash: hash, pending_cliente_id: 'client-001' })
    expect(stored.verify_expires_at).toEqual(expect.any(String))
    for (const turn of [sent, wrong, resent]) {
      const leaving = JSON.stringify(turn)
      expect(leaving).not.toMatch(/verify_code_hash|verify_expires_at|pending_cliente_id|client-001/)
      expect(leaving).not.toContain(hash)
      expect(leaving).not.toContain(stored.verify_expires_at as string)
      expect(turn.cliente_id).toBeUndefined()
    }
    // The rest of the turn's data is still there
    expect(sent.metrics.extractedData).toMatchObject({ phone_verified: false, verify_sends: 1 })
  })

  it('no log line contains the code or the phone', async () => {
    const lines: string[] = []
    const record = (...args: unknown[]) => { lines.push(args.map(a => (typeof a === 'string' ? a : JSON.stringify(a))).join(' ')) }
    const spies = (['log', 'info', 'warn', 'error', 'debug'] as const).map(m => jest.spyOn(console, m).mockImplementation(record))
    try {
      // Fixed session ids: a random one could contain the digits looked for below
      const opened = setup('log-opened')
      await toCodeStep(opened.say)
      await opened.say(WRONG)
      await opened.say('resend')
      await opened.say(SMS_CODE)

      const locked = setup('log-locked')
      await toCodeStep(locked.say)
      for (const guess of [WRONG, '111 111', '222-222']) await locked.say(guess)
      await locked.say('3pm')

      // The account cannot be read after the right code (the service answers "not found" on a database error too)
      const unread = setup('log-unread')
      await toCodeStep(unread.say)
      unread.services.findCustomerByPhone.mockResolvedValue({ found: false })
      await unread.say(SMS_CODE)
      // …and the session write failing on a guess
      const unsaved = setup('log-unsaved')
      await toCodeStep(unsaved.say)
      unsaved.services.updateSession.mockRejectedValue(new Error('row with 7045551234 and code 654321 rejected'))
      await unsaved.say(WRONG)
    } finally {
      spies.forEach(s => s.mockRestore())
    }
    const all = lines.join('\n')
    expect(lines.length).toBeGreaterThan(0) // the real logger did write
    expect(all).not.toMatch(/123456|654321|111 ?111|222-?222/)
    expect(all).not.toMatch(/704\D{0,2}555\D?1234/)
    expect(all).not.toMatch(/John|Smith|123 Main/)
    // A read that failed is not reported as an account that changed hands
    expect(all).toContain('[verify] account not readable after the right code')
    expect(all).not.toContain('the account changed')
  })
})
