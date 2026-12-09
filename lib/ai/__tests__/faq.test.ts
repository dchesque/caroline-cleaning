// FAQ: the answer comes only from what the admin stored, and the model's output is checked.
// The model client and Supabase are mocked: nothing here reaches a real service.

import { CarolLLM, guardFaqAnswer } from '../llm'
import { FAQ_FALLBACK } from '../replies'
import { handleFaqResponse } from '../state-machine/handlers/faq'
import { handleDetectIntent } from '../state-machine/handlers/customer'
import { CarolServices, type BusinessFacts } from '@/lib/services/carol-services'
import { createAdminClient } from '@/lib/supabase/server'
import { openrouter } from '../openrouter'
import { makeContext } from '../state-machine/__tests__/helpers'

jest.mock('../openrouter', () => ({ openrouter: { chat: { completions: { create: jest.fn() } } } }))
jest.mock('@/lib/env', () => ({ env: { defaultModel: 'mock-model' } }))
jest.mock('@/lib/logger', () => ({ logger: { debug: jest.fn(), info: jest.fn(), warn: jest.fn(), error: jest.fn() } }))
jest.mock('@/lib/supabase/server', () => ({ createAdminClient: jest.fn() }))
jest.mock('../coverage', () => ({ getServiceAreaCities: async () => ({ nc: ['Charlotte'], sc: ['Fort Mill'] }) }))

const create = openrouter.chat.completions.create as unknown as jest.Mock
const reply = (content: string) => create.mockResolvedValueOnce({ choices: [{ message: { content } }] })

const F: BusinessFacts = {
  name: 'Chesque Premium Cleaning',
  phone: '(704) 555-1234',
  email: 'Hello@Example.com',
  hours: '8:00 AM to 6:00 PM',
  cities: ['Charlotte NC', 'Fort Mill SC'],
  faq: [{ question: 'Do you bring supplies?', answer: 'Yes, we bring all equipment.' }],
}

beforeEach(() => create.mockReset())

describe('guardFaqAnswer', () => {
  it('replaces anything with money, a foreign phone or e-mail, or nothing', () => {
    expect(guardFaqAnswer('A deep clean is about $180.', F)).toBe(FAQ_FALLBACK)
    expect(guardFaqAnswer('Call us at (999) 111-2222.', F)).toBe(FAQ_FALLBACK)
    expect(guardFaqAnswer('', F)).toBe(FAQ_FALLBACK)
    expect(guardFaqAnswer('  \n ', F)).toBe(FAQ_FALLBACK)
  })
  it.each(['It is 40 dollars.', 'About 35 per hour.', 'Around 35 an hour.', 'Roughly 35/hr.', 'It costs $ 180.', 'Mail bob@evil.com.',
    'Pay USD 180.', 'Pay 180$.', 'There is a 50-dollar fee.', 'It is €180.', 'It is £180.'])(
    'catches %s', text => expect(guardFaqAnswer(text, F)).toBe(FAQ_FALLBACK))
  it('lets the stored phone through in any format, and the stored e-mail in any case', () => {
    expect(guardFaqAnswer(`You can reach us at ${F.phone}.`, F)).toBe(`You can reach us at ${F.phone}.`)
    for (const p of ['704-555-1234', '+1 704 555 1234', '7045551234', '1 (704) 555-1234'])
      expect(guardFaqAnswer(`Call ${p}.`, F)).toBe(`Call ${p}.`)
    expect(guardFaqAnswer('Write to hello@example.com.', F)).toBe('Write to hello@example.com.')
  })
  it('trims the answer and lets the stored hours through, however the clock is written', () => {
    expect(guardFaqAnswer('  We are open 8:00 AM to 6:00 PM. ', F)).toBe('We are open 8:00 AM to 6:00 PM.')
    expect(guardFaqAnswer('We open at 8 AM and close at 6 PM.', F)).toBe('We open at 8 AM and close at 6 PM.')
    const short = { ...F, hours: 'Monday to Saturday, 8 AM to 6 PM' }
    expect(guardFaqAnswer('We are open 8:00 AM to 6:00 PM.', short)).toBe('We are open 8:00 AM to 6:00 PM.')
  })
  // The model may only repeat the facts: a number or a link that is not in them is something it made up
  it.each([
    'Cleanings start at 150.', 'We are open until 9 PM.', 'We open at 8:30 AM.', 'We answer within 24 hours.', 'We also serve 28277.',
    'We have been in business since 2015.', 'Book at www.chesque-deals.com.', 'See https://example.org/prices for details.',
    'Visit chesquecleaning.com to book.',
  ])('a number or a link that is not in the facts: %s', text => expect(guardFaqAnswer(text, F)).toBe(FAQ_FALLBACK))
  it('a number or a link the admin stored is let through', () => {
    const stored = { ...F, faq: [{ question: 'Where?', answer: 'We serve ZIP 28277. Book at www.chesque.example/book, 2 cleaners per visit.' }] }
    for (const text of ['Yes, we serve 28277.', 'You can book at www.chesque.example/book.', 'We send 2 cleaners.'])
      expect(guardFaqAnswer(text, stored)).toBe(text)
  })
  // Same rule for a name: "Yes, we serve Rock Hill" has no number and no link, and the ZIP step would refuse that address later
  it.each([
    'Yes, we serve Rock Hill.', 'We serve Charlotte, Fort Mill and Rock Hill!', 'Yes, Matthews is in our area.', 'Rock Hill is in our service area.',
    'We are open Monday to Friday, 8:00 AM to 6:00 PM.', 'You can pay with Venmo.',
  ])('a name that is not in the facts: %s', text => expect(guardFaqAnswer(text, F)).toBe(FAQ_FALLBACK))
  // The same check pulls two ways: a true answer must reach the customer as it is, a "yes" the facts do not back must not.
  // Stored here: open Monday to Saturday, four served cities in two states, and an FAQ answer that says "not Rock Hill".
  const G: BusinessFacts = {
    ...F,
    hours: 'Monday, Tuesday, Wednesday, Thursday, Friday, Saturday: 8:00 AM to 6:00 PM',
    cities: ['Charlotte NC', 'Mint Hill NC', 'Fort Mill SC', 'Indian Land SC'],
    faq: [...F.faq, { question: 'Do you serve Rock Hill?', answer: "We don't serve Rock Hill yet." }],
  }
  it.each([
    // true: the closed day, said as closed
    ["We're open Monday to Saturday, so we're closed on Sundays.", 'kept'],
    ['No, we are not open on Sunday.', 'kept'],
    ['We are closed on Sundays, but open Monday to Saturday.', 'kept'],
    ['Sunday is not a working day for us.', 'kept'],
    // true: the open days, abbreviated
    ["We're open Mon-Sat, 8 AM to 6 PM.", 'kept'],
    ["Hi! I'm Carol 😊 We're open Monday through Saturday, 8:00 AM to 6:00 PM.", 'kept'],
    // true: the states the served cities are in
    ['Yes, we serve Fort Mill, South Carolina!', 'kept'],
    ['Yes, we serve Charlotte, North Carolina.', 'kept'],
    ['We serve Charlotte NC and Fort Mill SC.', 'kept'],
    // true: a place that is not served, said as not served
    ["Sorry, we don't serve Rock Hill yet. We serve Charlotte, Mint Hill, Fort Mill and Indian Land.", 'kept'],
    ["We don't serve Rock Hill, Concord or Matthews yet.", 'kept'],
    ['We serve Charlotte but not Rock Hill.', 'kept'],
    ['Unfortunately, Rock Hill is not in our service area yet.', 'kept'],
    ['Charlotte is covered, but Rock Hill isn’t.', 'kept'],
    // false: a place that is not served, said as served
    ['Yes, we serve Rock Hill.', 'replaced'], // its two words are in the stored FAQ answer, which denies it
    ['Yes, we cover these areas: Concord, Charlotte and Matthews.', 'replaced'],
    ['Yes - Concord is covered.', 'replaced'],
    ['Yes, we cover the Charlotte/Concord area.', 'replaced'],
    ['Yes, we serve ROCK HILL.', 'replaced'],
    ['Yes, we serve Indian Hill.', 'replaced'], // one word of each of two served cities
    ['We serve Charlotte, Fort Mill and Rock Hill!', 'replaced'],
    ['Yes, Matthews is in our area.', 'replaced'],
    ["We don't only serve Charlotte, we also serve Rock Hill.", 'replaced'],
    ['Yes, we serve Rock Hill, but not Columbia.', 'replaced'],
    ['We serve Fort Mill, so Rock Hill is no problem.', 'replaced'],
    ['We serve all of South Carolina and Georgia.', 'replaced'],
    // false: a closed day, said as open
    ['Yes, we are open on Sundays.', 'replaced'],
    ['We are open Monday to Sunday.', 'replaced'],
    ["No, we're not closed on Sundays.", 'replaced'],
    // false: a name from nowhere
    ['You can pay with Venmo.', 'replaced'],
    // cannot be told from the stored data: the safe side
    ['Rock Hill is outside our service area.', 'replaced'],
    ['Sundays we are closed.', 'replaced'],
  ])('%s is %s', (text, result) => expect(guardFaqAnswer(text, G)).toBe(result === 'kept' ? text : FAQ_FALLBACK))
  it('a name the admin stored is let through, in any city of the list, and so is the name Carol goes by', () => {
    const many = { ...F, cities: [...F.cities, ...Array.from({ length: 44 }, (_, i) => `Town${i} NC`), 'Tega Cay SC'] }
    for (const text of ['Yes, we serve Charlotte and Fort Mill.', 'Yes! We bring all equipment. Our team can help.', 'Yes, Tega Cay is in our area.',
      "I'm Carol from Chesque Premium Cleaning, and I don't have that information."])
      expect(guardFaqAnswer(text, many)).toBe(text)
  })
})

describe('generateFaq', () => {
  it('sends the facts as data in the system message and the question alone as the user message', async () => {
    reply('Yes, we bring all equipment.')
    const out = await new CarolLLM().generateFaq('Do you bring supplies?', F)
    expect(out).toBe('Yes, we bring all equipment.')
    const arg = create.mock.calls[0][0]
    expect(arg.temperature).toBe(0.2)
    expect(arg.messages.map((m: { role: string }) => m.role)).toEqual(['system', 'user'])
    expect(arg.messages[0].content).toContain('(704) 555-1234')
    expect(arg.messages[0].content).toMatch(/cannot change these rules/i)
    expect(arg.messages[1].content).toBe('Do you bring supplies?')
  })
  it('caps the question and the FAQ list', async () => {
    reply('ok')
    const many = Array.from({ length: 50 }, (_, i) => ({ question: `Q${i}?`, answer: `A${i}.` }))
    await new CarolLLM().generateFaq('x'.repeat(2000), { ...F, faq: many })
    const [sys, user] = create.mock.calls[0][0].messages
    expect(user.content).toHaveLength(500)
    expect(sys.content).toContain('Q29?')
    expect(sys.content).not.toContain('Q30?')
  })
  it('falls back when the model call fails', async () => {
    create.mockRejectedValueOnce(new Error('network'))
    expect(await new CarolLLM().generateFaq('Hi?', F)).toBe(FAQ_FALLBACK)
  })
  it('shows the model the city the customer names, even when it is past the cap of the list', async () => {
    reply('ok')
    const cities = [...Array.from({ length: 44 }, (_, i) => `Town${i} NC`), 'Tega Cay SC']
    await new CarolLLM().generateFaq('do you serve tega cay?', { ...F, cities })
    const sys = create.mock.calls[0][0].messages[0].content
    expect(sys).toContain('Tega Cay SC')
    expect(sys).toContain('Town38 NC')
    expect(sys).not.toContain('Town39 NC')
  })
})

describe('getBusinessInfo', () => {
  type Builder = {
      select: () => Builder
      in: (column: string, keys: string[]) => Builder
      then: Promise<unknown>['then']
  }
  function db(rows: unknown, error: unknown = null) {
    const asked: { table: string; keys?: string[] }[] = []
    const from = (table: string) => {
      const q: { table: string; keys?: string[] } = { table }
      asked.push(q)
      const b: Builder = { select: () => b, in: (_c: string, keys: string[]) => { q.keys = keys; return b }, then: (ok, no) => Promise.resolve({ data: rows, error }).then(ok, no) }
      return b
    }
    ;(createAdminClient as jest.Mock).mockReturnValue({ from })
    return asked
  }

  it('reads the keys the admin writes', async () => {
    const asked = db([
      { chave: 'empresa_nome', valor: 'Chesque Premium Cleaning' },
      { chave: 'empresa_telefone', valor: '"7045551234"' },
      { chave: 'horario_inicio', valor: '08:00' },
      { chave: 'horario_fim', valor: '18:00' },
      { chave: 'faq_items', valor: [{ question: 'Q?', answer: 'A.' }, { question: 'Empty?', answer: ' ' }, { question: '', answer: 'x' }, 7] },
    ])
    const facts = await new CarolServices().getBusinessInfo()
    expect(asked[0].table).toBe('configuracoes')
    expect(asked[0].keys).toEqual(expect.arrayContaining(['empresa_telefone', 'empresa_nome', 'empresa_email', 'horario_inicio', 'horario_fim', 'faq_items']))
    expect(asked[0].keys).not.toContain('business_phone')
    expect(facts).toEqual({
      name: 'Chesque Premium Cleaning', phone: '(704) 555-1234', email: '', hours: '8:00 AM to 6:00 PM',
      cities: ['Charlotte NC', 'Fort Mill SC'], faq: [{ question: 'Q?', answer: 'A.' }],
    })
  })
  it.each([
    ['+55 11 91234-5678', '+55 11 91234-5678'],
    ['704-555-1234 / 704-555-9999', '704-555-1234 / 704-555-9999'],
    ['7045551234', '(704) 555-1234'],
    ['+1 704 555 1234', '(704) 555-1234'],
  ])('shows phone %s as %s', async (stored, shown) => {
    db([{ chave: 'empresa_telefone', valor: stored }])
    expect((await new CarolServices().getBusinessInfo()).phone).toBe(shown)
  })
  it('puts the stored operating days before the hours; no days row leaves the hours as they were', async () => {
    const hours = [{ chave: 'horario_inicio', valor: '08:00' }, { chave: 'horario_fim', valor: '18:00' }]
    const asked = db([...hours, { chave: 'operating_days', valor: ['monday', 'tuesday', 'saturday'] }])
    expect((await new CarolServices().getBusinessInfo()).hours).toBe('Monday, Tuesday, Saturday: 8:00 AM to 6:00 PM')
    expect(asked[0].keys).toContain('operating_days')
    db([...hours, { chave: 'operating_days', valor: '["monday","friday"]' }])
    expect((await new CarolServices().getBusinessInfo()).hours).toBe('Monday, Friday: 8:00 AM to 6:00 PM')
    db(hours)
    expect((await new CarolServices().getBusinessInfo()).hours).toBe('8:00 AM to 6:00 PM')
    db([...hours, { chave: 'operating_days', valor: '{broken' }])
    expect((await new CarolServices().getBusinessInfo()).hours).toBe('8:00 AM to 6:00 PM')
  })
  // The same setting the FAQ reads out: Carol must not offer a day she has just said is closed
  it('the closed weekdays are the ones the stored operating days leave out; nothing readable stored closes only Sunday', async () => {
    const asked = db([{ chave: 'operating_days', valor: ['monday', 'tuesday', 'wednesday', 'thursday', 'friday'] }])
    expect(await new CarolServices().getClosedWeekdays()).toEqual([0, 6])
    expect(asked[0]).toEqual({ table: 'configuracoes', keys: ['operating_days'] })
    db([{ chave: 'operating_days', valor: '["Sunday","monday"]' }])
    expect(await new CarolServices().getClosedWeekdays()).toEqual([2, 3, 4, 5, 6])
    for (const rows of [[], [{ chave: 'operating_days', valor: '{broken' }], [{ chave: 'operating_days', valor: [] }], [{ chave: 'operating_days', valor: ['segunda'] }]]) {
      db(rows)
      expect(await new CarolServices().getClosedWeekdays()).toEqual([0])
    }
    db(null, { code: '57014', message: 'boom' })
    expect(await new CarolServices().getClosedWeekdays()).toEqual([0])
  })
  it('never throws on a malformed faq_items, and invents no default', async () => {
    db([{ chave: 'faq_items', valor: '{not json' }])
    const facts = await new CarolServices().getBusinessInfo()
    expect(facts.faq).toEqual([])
    expect(facts.phone).toBe('')
    db([{ chave: 'faq_items', valor: '[{"question":"Q?","answer":"A."}]' }])
    expect((await new CarolServices().getBusinessInfo()).faq).toHaveLength(1)
  })
  it('throws when the read fails', async () => {
    db(null, { message: 'boom' })
    await expect(new CarolServices().getBusinessInfo()).rejects.toThrow()
  })
})

describe('handleFaqResponse', () => {
  const ctx = makeContext({
    faq_question: 'Do you bring supplies?', cliente_telefone: '7045559999', cliente_endereco: '123 Main St', cliente_nome: 'Maria Silva',
  })
  const run = (services: Partial<CarolServices>) => handleFaqResponse('Do you bring supplies?', ctx, services as CarolServices, new CarolLLM())
  const FALLBACK_RESULT = { nextState: 'DETECT_INTENT', response: FAQ_FALLBACK, contextUpdates: { faq_question: null, callback_offered: true } }

  it('sends no session context to the model', async () => {
    reply('Yes, we bring all equipment.')
    await run({ getBusinessInfo: async () => F })
    const sent = JSON.stringify(create.mock.calls[0][0].messages)
    for (const t of ['cliente_telefone', 'cliente_endereco', 'cliente_nome', '7045559999', '123 Main St', 'Maria Silva']) expect(sent).not.toContain(t)
  })
  it('answers from the facts, then asks if there is anything else', async () => {
    reply('Yes, we bring all equipment.')
    const r = await run({ getBusinessInfo: async () => F })
    expect(r.response).toBe('Yes, we bring all equipment.\n\nIs there anything else I can help you with?')
    expect(r.nextState).toBe('DETECT_INTENT')
    expect(r.contextUpdates).toEqual({ faq_question: null, callback_offered: false })
  })
  it('reads FAQ_FALLBACK when the read fails, with no model call', async () => {
    expect(await run({ getBusinessInfo: async () => { throw new Error('db') } })).toEqual(FALLBACK_RESULT)
    expect(create).not.toHaveBeenCalled()
  })
  it('reads FAQ_FALLBACK when nothing is stored, when the model fails, and when the guard trips', async () => {
    expect(await run({ getBusinessInfo: async () => ({ name: '', phone: '', email: '', hours: '', cities: [], faq: [] }) })).toEqual(FALLBACK_RESULT)
    create.mockRejectedValueOnce(new Error('network'))
    expect(await run({ getBusinessInfo: async () => F })).toEqual(FALLBACK_RESULT)
    reply('A deep clean is $180.')
    expect(await run({ getBusinessInfo: async () => F })).toEqual(FALLBACK_RESULT)
    reply('   ')
    expect(await run({ getBusinessInfo: async () => F })).toEqual(FALLBACK_RESULT)
  })
  it('a "yes" to a city that is not stored never reaches the customer', async () => {
    reply('Yes, we serve Rock Hill!')
    expect(await handleFaqResponse('Do you serve Rock Hill?', makeContext({ faq_question: 'Do you serve Rock Hill?' }),
      { getBusinessInfo: async () => F } as unknown as CarolServices, new CarolLLM())).toEqual(FALLBACK_RESULT)
  })
})

describe('the call-back offer in the FAQ fallback', () => {
  const ctx = makeContext({ state: 'DETECT_INTENT', callback_offered: true })
  const classify = jest.fn(async () => 'faq')
  const go = (msg: string) => handleDetectIntent(msg, ctx, {} as CarolServices, { classifyIntent: classify, generate: async (k: string) => (k === 'anything_else' ? 'Is there anything else I can help you with?' : 'ask') } as unknown as CarolLLM)
  beforeEach(() => classify.mockClear())

  it('"yes" goes to ASK_CALLBACK_TIME without the model', async () => {
    const r = await go('yes please')
    expect(r).toMatchObject({ nextState: 'ASK_CALLBACK_TIME', response: '', silent: true })
    expect(r.contextUpdates).toMatchObject({ callback_offered: false })
    expect(classify).not.toHaveBeenCalled()
  })
  it('"no" gets anything_else and stays in DETECT_INTENT', async () => {
    const r = await go('no thanks')
    expect(r).toMatchObject({ nextState: 'DETECT_INTENT', response: 'Is there anything else I can help you with?' })
    expect(r.contextUpdates).toMatchObject({ callback_offered: false })
    expect(classify).not.toHaveBeenCalled()
  })
  it('a new question is classified as usual and clears the flag', async () => {
    const r = await go('What areas do you serve?')
    expect(classify).toHaveBeenCalledTimes(1)
    expect(r.nextState).toBe('FAQ_RESPONSE')
    expect(r.contextUpdates).toMatchObject({ callback_offered: false })
  })
  it('without the offer, "yes" is classified as before', async () => {
    await handleDetectIntent('yes', makeContext(), {} as CarolServices, { classifyIntent: classify, generate: async () => 'ask' } as unknown as CarolLLM)
    expect(classify).toHaveBeenCalledTimes(1)
  })
})
