// Handlers that WRITE read their answer by code only; unclear means ask again, never act.
import { handleConfirmCancelResponse } from '../handlers/cancel'
import { handleConfirmReschedule } from '../handlers/reschedule'
import { handleConfirmSummary, handleCollectDate, handleAskAddons, handleCollectTime } from '../handlers/booking'
import { handleConfirmPhone } from '../handlers/phone'
import { handleUpdateClientInfo } from '../handlers/guardrail'
import { handleScheduleCallback } from '../handlers/callback'
import { REPLIES } from '@/lib/ai/replies'

const llm = () => ({
  generate: jest.fn(async (k: keyof typeof REPLIES, d: unknown) => (REPLIES[k] as (x: unknown) => string)(d)),
  classifyIntent: jest.fn(async () => 'yes'), // a model that always says yes: must never be consulted on a write
  extract: jest.fn(async () => null as unknown),
})
const services = () => ({
  cancelAppointment: jest.fn(async () => ({ status: 'cancelled' })),
  confirmAppointment: jest.fn(async () => undefined),
  updateLead: jest.fn(async (_id: string, u: Record<string, unknown>) => ({ status: 'updated', updated_fields: Object.keys(u) })),
  checkZipCoverage: jest.fn(async () => ({ covered: true, area_name: 'Charlotte', additional_fee: 0 })),
  getClosedWeekdays: jest.fn(async () => [0]),
  getServiceDuration: jest.fn(async () => 120),
  getAddons: jest.fn(async () => []),
})
// The handlers only touch the methods these fakes have: a partial fake stands in for the whole service / model class
const asServices = (fake: object) => fake as unknown as Parameters<StateHandler>[2]
const asLlm = (fake: object) => fake as unknown as Parameters<StateHandler>[3]
const ctx = (o: Record<string, unknown> = {}): SessionContext => ({
  retry_count: 0, target_appointment_id: 'a1', cliente_id: 'c1', cliente_telefone: '7045551234',
  appointments: [{ id: 'a1', date: '2026-12-14', time: '14:00' }],
  booking_id: 'b1', cliente_nome: 'Ann', cliente_endereco: '1 Main St, Fort Mill, SC 29708', selected_date: '2026-12-14',
  selected_time: '14:00', service_type: 'regular', ...o,
})

describe('CONFIRM_CANCEL polarity', () => {
  it.each(['cancel it', 'cancel', 'please cancel', 'yes cancel', 'go ahead'])('%s cancels', async m => {
    const l = llm()
    const r = await handleConfirmCancelResponse(m, ctx(), asServices(services()), asLlm(l))
    expect(r.nextState).toBe('CANCEL_APPOINTMENT')
    expect(l.classifyIntent).not.toHaveBeenCalled()
  })
  it.each(['keep it', 'leave it', "don't cancel", 'no keep it', 'never mind'])('%s keeps the visit', async m => {
    const r = await handleConfirmCancelResponse(m, ctx(), asServices(services()), asLlm(llm()))
    expect(r.nextState).toBe('DETECT_INTENT')
  })
  it('unclear asks again and never calls the model', async () => {
    const l = llm()
    const r = await handleConfirmCancelResponse('hmm let me think', ctx(), asServices(services()), asLlm(l))
    expect(r.nextState).toBe('CONFIRM_CANCEL')
    expect(l.classifyIntent).not.toHaveBeenCalled()
  })
})

describe('CONFIRM_RESCHEDULE polarity', () => {
  it.each(['change it', 'reschedule', 'move it', 'yes, change it'])('%s reschedules', async m => {
    const s = services()
    const r = await handleConfirmReschedule(m, ctx(), asServices(s), asLlm(llm()))
    expect(r.nextState).toBe('ASK_DATE')
    expect(r.contextUpdates?.reschedule_from_id).toBe('a1')
    expect(s.cancelAppointment).not.toHaveBeenCalled() // the old visit goes only when the new one is booked
  })
  it.each(['keep it', 'leave it'])('%s keeps the visit', async m => {
    const s = services()
    const r = await handleConfirmReschedule(m, ctx(), asServices(s), asLlm(llm()))
    expect(r.nextState).toBe('DETECT_INTENT')
    expect(s.cancelAppointment).not.toHaveBeenCalled()
  })
  it('unclear changes nothing', async () => {
    const s = services()
    const l = llm()
    const r = await handleConfirmReschedule('what time again', ctx(), asServices(s), asLlm(l))
    expect(r.nextState).toBe('CONFIRM_RESCHEDULE')
    expect(s.cancelAppointment).not.toHaveBeenCalled()
    expect(l.classifyIntent).not.toHaveBeenCalled()
  })
})

describe('CONFIRM_SUMMARY keeps the parser meaning', () => {
  it('"cancel" is a no; the model is not consulted', async () => {
    const s = services()
    const l = llm()
    const r = await handleConfirmSummary('cancel', ctx(), asServices(s), asLlm(l))
    expect(r.nextState).toBe('DETECT_INTENT')
    expect(l.classifyIntent).not.toHaveBeenCalled()
  })
  it('"ok keep it" is unclear: nothing is confirmed or cancelled', async () => {
    const s = services()
    const r = await handleConfirmSummary('ok keep it', ctx(), asServices(s), asLlm(llm()))
    expect(r.nextState).toBe('CONFIRM_SUMMARY')
    expect(s.confirmAppointment).not.toHaveBeenCalled()
    expect(s.cancelAppointment).not.toHaveBeenCalled()
  })
})

describe('CONFIRM_PHONE', () => {
  it('"no, it\'s 704-555-9999" takes the number from the message', async () => {
    const l = llm()
    const r = await handleConfirmPhone("no, it's 704-555-9999", ctx(), asServices(services()), asLlm(l))
    expect(r.nextState).toBe('CONFIRM_PHONE')
    expect(r.contextUpdates?.cliente_telefone).toBe('7045559999')
  })
  it('the model is offered "unclear" and only an exact option counts', async () => {
    const l = llm()
    l.classifyIntent.mockResolvedValue('unknown')
    const r = await handleConfirmPhone('hmm well', ctx(), asServices(services()), asLlm(l))
    expect(l.classifyIntent).toHaveBeenCalledWith('hmm well', ['yes', 'no', 'correction', 'unclear'], { exact: true })
    expect(r.nextState).toBe('CONFIRM_PHONE')
  })
})

describe('COLLECT_DATE says why', () => {
  const run = async (m: string) => handleCollectDate(m, ctx(), asServices(services()), asLlm(llm()))
  it('today', async () => expect((await run('today')).response).toBe(REPLIES.date_same_day({})))
  it('Sunday', async () => expect((await run('sunday')).response).toBe(REPLIES.date_closed({ date: '2026-12-13' })))
})

describe('CONFIRM_CANCEL / CONFIRM_RESCHEDULE: reassurance is unclear', () => {
  it.each(['no worries', 'no problem', "that's fine", "it's fine"])('%s asks again', async m => {
    const s = services()
    const c = await handleConfirmCancelResponse(m, ctx(), asServices(s), asLlm(llm()))
    const r = await handleConfirmReschedule(m, ctx(), asServices(s), asLlm(llm()))
    expect(c.nextState).toBe('CONFIRM_CANCEL')
    expect(r.nextState).toBe('CONFIRM_RESCHEDULE')
    expect(s.cancelAppointment).not.toHaveBeenCalled()
  })
  it.each(['I want to cancel', 'cancel my appointment'])('%s cancels', async m => {
    expect((await handleConfirmCancelResponse(m, ctx(), asServices(services()), asLlm(llm()))).nextState).toBe('CANCEL_APPOINTMENT')
  })
  it.each(["I'll keep it", 'I want to keep it'])('%s keeps', async m => {
    expect((await handleConfirmCancelResponse(m, ctx(), asServices(services()), asLlm(llm()))).nextState).toBe('DETECT_INTENT')
  })
})

describe('COLLECT_TIME: a negated or double answer never books', () => {
  it.each(['not 2pm', 'anything but 2', '2pm or 10am', 'cant do 2pm', 'the first one at 2pm', 'last one, 10am', 'the first one 2', 'first, 2', 'can´t do 2pm', 'aint free at 2pm'])('%s asks again and the model is not consulted', async m => {
    const l = llm()
    l.extract.mockResolvedValue({ time: '14:00' }) // a model that would happily pick 2pm
    const r = await handleCollectTime(m, ctx({ available_slots: [{ time: '10:00' }, { time: '14:00' }] }), asServices(services()), asLlm(l))
    expect(r.nextState).toBe('COLLECT_TIME')
    expect(r.contextUpdates?.selected_time).toBeUndefined()
    expect(l.extract).not.toHaveBeenCalled()
  })
})

describe('ASK_ADDONS', () => {
  const addons = [
    { codigo: 'oven', nome: 'Oven', descricao: null, minutos_adicionais: 30 },
    { codigo: 'fridge', nome: 'Fridge', descricao: null, minutos_adicionais: 20 },
  ]
  const svc = () => ({ ...services(), getAddons: jest.fn(async () => addons) })
  it('"no fridge, just the oven" is not a decline', async () => {
    const l = llm()
    l.extract.mockResolvedValue({ selected_codigos: ['oven'] })
    const r = await handleAskAddons('no fridge, just the oven', ctx(), asServices(svc()), asLlm(l))
    expect(r.contextUpdates?.selected_addons).toEqual([addons[0]])
  })
  it.each(['no', 'no extras', 'no add-ons', 'none, thanks', 'nothing else', 'skip that', "no I'm good"])('"%s" declines', async m => {
    const r = await handleAskAddons(m, ctx(), asServices(svc()), asLlm(llm()))
    expect(r.nextState).toBe('ASK_DATE')
    expect(r.contextUpdates?.selected_addons).toEqual([])
  })
  it('codes outside the list ask again', async () => {
    const l = llm()
    l.extract.mockResolvedValue({ selected_codigos: ['windows'] })
    const r = await handleAskAddons('the windows', ctx(), asServices(svc()), asLlm(l))
    expect(r.nextState).toBe('ASK_ADDONS')
  })
})

describe('UPDATE_CLIENT_INFO address', () => {
  it('with a ZIP: address and zip_code are saved together and the context follows', async () => {
    const s = services()
    const l = llm()
    l.extract.mockResolvedValue({ updates: { address: '9 Oak Ave, Charlotte, NC 28202' } })
    const r = await handleUpdateClientInfo('my address is 9 Oak Ave, Charlotte, NC 28202', ctx(), asServices(s), asLlm(l))
    expect(s.updateLead).toHaveBeenCalledWith('c1', { endereco_completo: '9 Oak Ave, Charlotte, NC 28202', zip_code: '28202' })
    expect(r.contextUpdates).toMatchObject({ cliente_endereco: '9 Oak Ave, Charlotte, NC 28202', cliente_zip: '28202' })
  })
  it('the re-ask clears update_request so the NEXT message is read fresh', async () => {
    const s = services()
    const l = llm()
    l.extract.mockResolvedValueOnce({ updates: { address: '9 Oak Ave' } })
    const first = await handleUpdateClientInfo('9 Oak Ave', ctx({ update_request: 'change my address to 9 Oak Ave' }), asServices(s), asLlm(l))
    expect(first.contextUpdates?.update_request).toBeNull()
    expect(first.response).toBe(REPLIES.need_zip_update({}))
    // next turn: context has no update_request, the new message goes to the model
    l.extract.mockResolvedValueOnce({ updates: { address: '9 Oak Ave, Charlotte, NC 28202' } })
    const second = await handleUpdateClientInfo('9 Oak Ave, Charlotte, NC 28202', ctx({ ...first.contextUpdates }), asServices(s), asLlm(l))
    expect(l.extract).toHaveBeenLastCalledWith('client_update', '9 Oak Ave, Charlotte, NC 28202')
    expect(s.updateLead).toHaveBeenCalledWith('c1', { endereco_completo: '9 Oak Ave, Charlotte, NC 28202', zip_code: '28202' })
    expect(second.contextUpdates?.cliente_zip).toBe('28202')
  })
  it('a house number is not the ZIP', async () => {
    const s = services()
    const l = llm()
    l.extract.mockResolvedValue({ updates: { address: '12345 Main St, Charlotte NC 28277' } })
    await handleUpdateClientInfo('x', ctx(), asServices(s), asLlm(l))
    expect(s.updateLead).toHaveBeenCalledWith('c1', { endereco_completo: '12345 Main St, Charlotte NC 28277', zip_code: '28277' })
  })
  it('without a ZIP: nothing is saved, Carol asks for it', async () => {
    const s = services()
    const l = llm()
    l.extract.mockResolvedValue({ updates: { address: '9 Oak Ave', name: 'Bea' } })
    const r = await handleUpdateClientInfo('9 Oak Ave', ctx(), asServices(s), asLlm(l))
    expect(s.updateLead).not.toHaveBeenCalled()
    expect(r.response).toBe(REPLIES.need_zip_update({}))
    expect(r.nextState).toBe('UPDATE_CLIENT_INFO')
  })
})

describe('COLLECT_DATE: a negated date is not read, not even by the model', () => {
  it.each(['not friday', 'cant do friday'])('%s asks again', async m => {
    const l = llm()
    l.extract.mockResolvedValue({ date: '2099-01-02' })
    const r = await handleCollectDate(m, ctx(), asServices(services()), asLlm(l))
    expect(r.nextState).toBe('COLLECT_DATE')
    expect(l.extract).not.toHaveBeenCalled()
  })
})

describe('SCHEDULE_CALLBACK: approximate times go to the model, not back to the customer', () => {
  it.each(['call me at 3 or so', '3pm or later', 'between 2pm and 4pm', 'not before 3pm'])('%s', async m => {
    const l = llm()
    l.extract.mockResolvedValue({ time: '15:00' })
    const s = { ...services(), scheduleCallback: jest.fn(async () => ({ status: 'scheduled' })) }
    const r = await handleScheduleCallback(m, ctx(), asServices(s), asLlm(l))
    expect(l.extract).toHaveBeenCalledWith('callback_time', m)
    expect(s.scheduleCallback).toHaveBeenCalledWith(expect.objectContaining({ preferred_time: '15:00' }))
    expect(r.nextState).toBe('DONE')
  })
})

// ── Round 4: the three writing confirmations read a closed list of yes answers ──

describe('writing confirmations: only a sentence of the closed list acts', () => {
  it.each(["I'm fine", 'so is it confirmed', 'ok is that ok', 'do i confirm', 'will do', 'no worries', 'yes?'])(
    'CONFIRM_SUMMARY: "%s" shows the summary again', async m => {
      const s = services()
      const l = llm()
      const r = await handleConfirmSummary(m, ctx({ booking_id: null }), asServices(s), asLlm(l))
      expect(r.nextState).toBe('CONFIRM_SUMMARY')
      expect(s.cancelAppointment).not.toHaveBeenCalled()
      expect(l.classifyIntent).not.toHaveBeenCalled()
    })
  // The summary is Monday, December 14 at 2:00 PM. Another day or time, or a word that asks for a change, is a
  // correction even when it is phrased as a request: nothing is written, the date is asked again.
  it.each([
    'can we do wednesday instead', 'could you make it 3pm', 'wednesday would be better', '3pm please', 'the 16th would be better',
    'is there anything earlier?', 'a different day please',
  ])('CONFIRM_SUMMARY: "%s" is a correction: back to the date, nothing written', async m => {
    const s = services()
    const l = llm()
    const r = await handleConfirmSummary(m, ctx({ booking_id: null }), asServices(s), asLlm(l))
    expect(r).toMatchObject({
      nextState: 'ASK_DATE', response: REPLIES.booking_correction({}),
      contextUpdates: { selected_date: null, selected_time: null, available_slots: null },
    })
    expect(s.cancelAppointment).not.toHaveBeenCalled()
    expect(l.classifyIntent).not.toHaveBeenCalled()
  })
  it.each(['so monday at 2pm', 'monday the 14th then', '2pm it is'])(
    'CONFIRM_SUMMARY: "%s" repeats the summary\'s own day and time: not a correction, and not a yes', async m => {
      const r = await handleConfirmSummary(m, ctx({ booking_id: null }), asServices(services()), asLlm(llm()))
      expect(r.nextState).toBe('CONFIRM_SUMMARY')
    })
  it.each(['yes', 'Yes please!', 'go ahead and book it', "yes I'm sure", '👍'])('CONFIRM_SUMMARY: "%s" books', async m => {
    const r = await handleConfirmSummary(m, ctx({ booking_id: null }), asServices(services()), asLlm(llm()))
    expect(r.nextState).toBe('CREATE_BOOKING')
  })
  it.each(['ok i would like to book my cleaning', 'ok would you book my appointment', 'yes book', 'book it', "it's ok", 'all good', "I'm fine", 'no cancel it', 'is it cancelled'])(
    'CONFIRM_CANCEL: "%s" asks again: not cancelled, not kept', async m => {
      const l = llm()
      const r = await handleConfirmCancelResponse(m, ctx(), asServices(services()), asLlm(l))
      expect(r.nextState).toBe('CONFIRM_CANCEL')
      expect(l.classifyIntent).not.toHaveBeenCalled()
    })
  it.each(['yes cancel it', 'I would like to cancel', 'please cancel my appointment', 'ok'])('CONFIRM_CANCEL: "%s" cancels', async m => {
    expect((await handleConfirmCancelResponse(m, ctx(), asServices(services()), asLlm(llm()))).nextState).toBe('CANCEL_APPOINTMENT')
  })
  it.each(['book it', 'ok i would like to book my cleaning', "it's ok", "that's fine", 'yes cancel it'])(
    'CONFIRM_RESCHEDULE: "%s" asks again and the old visit stays', async m => {
      const s = services()
      const l = llm()
      const r = await handleConfirmReschedule(m, ctx(), asServices(s), asLlm(l))
      expect(r.nextState).toBe('CONFIRM_RESCHEDULE')
      expect(s.cancelAppointment).not.toHaveBeenCalled()
      expect(l.classifyIntent).not.toHaveBeenCalled()
    })
  it.each(['no keep the old one', 'no'])('CONFIRM_RESCHEDULE: "%s" keeps the visit', async m => {
    const s = services()
    const r = await handleConfirmReschedule(m, ctx(), asServices(s), asLlm(llm()))
    expect(r.nextState).toBe('DETECT_INTENT')
    expect(s.cancelAppointment).not.toHaveBeenCalled()
  })
})

describe('ASK_ADDONS round 4', () => {
  const addons = [
    { codigo: 'oven', nome: 'Oven', descricao: null, minutos_adicionais: 30 },
    { codigo: 'fridge', nome: 'Fridge', descricao: null, minutos_adicionais: 20 },
  ]
  const svc = () => ({ ...services(), getAddons: jest.fn(async () => addons) })
  it.each(['none of those', 'none of these', 'skip those', 'skip this', 'no all set', 'nope all set', 'no thats all', 'nope thats all', 'no thanks all good', 'pass on those'])(
    '"%s" declines without the model', async m => {
      const l = llm()
      const r = await handleAskAddons(m, ctx(), asServices(svc()), asLlm(l))
      expect(r.nextState).toBe('ASK_DATE')
      expect(r.contextUpdates?.selected_addons).toEqual([])
      expect(l.extract).not.toHaveBeenCalled()
    })
  it.each(['no, add all of those', 'nah add those'])('"%s" is a request, not a decline', async m => {
    const l = llm()
    l.extract.mockResolvedValue({ selected_codigos: ['oven', 'fridge'] })
    const r = await handleAskAddons(m, ctx(), asServices(svc()), asLlm(l))
    expect(r.contextUpdates?.selected_addons).toEqual(addons)
  })
})
