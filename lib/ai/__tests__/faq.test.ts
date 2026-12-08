// FAQ: the answer comes only from what the admin stored, and the model's output is checked.
// The model client and Supabase are mocked: nothing here reaches a real service.

import { CarolLLM, guardFaqAnswer } from '../llm'
import { FAQ_FALLBACK } from '../replies'
import { handleFaqResponse } from '../state-machine/handlers/faq'
import { CarolServices, type BusinessFacts } from '@/lib/services/carol-services'
import { createAdminClient } from '@/lib/supabase/server'
import { openrouter } from '../openrouter'
import { makeContext } from '../state-machine/__tests__/helpers'

jest.mock('../openrouter', () => ({ openrouter: { chat: { completions: { create: jest.fn() } } } }))
jest.mock('@/lib/env', () => ({ env: { defaultModel: 'mock-model' } }))
jest.mock('@/lib/logger', () => ({ logger: { debug: jest.fn(), info: jest.fn(), warn: jest.fn(), error: jest.fn() } }))
jest.mock('@/lib/supabase/server', () => ({ createAdminClient: jest.fn() }))
jest.mock('../coverage', () => ({ getServiceAreaCities: async () => ({ nc: ['Charlotte'], sc: ['Fort Mill'] }) }))

const create = (openrouter.chat.completions as any).create as jest.Mock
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
  it.each(['It is 40 dollars.', 'About 35 per hour.', 'Around 35 an hour.', 'Roughly 35/hr.', 'It costs $ 180.', 'Mail bob@evil.com.'])(
    'catches %s', text => expect(guardFaqAnswer(text, F)).toBe(FAQ_FALLBACK))
  it('lets the stored phone through in any format, and the stored e-mail in any case', () => {
    expect(guardFaqAnswer(`You can reach us at ${F.phone}.`, F)).toBe(`You can reach us at ${F.phone}.`)
    for (const p of ['704-555-1234', '+1 704 555 1234', '7045551234', '1 (704) 555-1234'])
      expect(guardFaqAnswer(`Call ${p}.`, F)).toBe(`Call ${p}.`)
    expect(guardFaqAnswer('Write to hello@example.com.', F)).toBe('Write to hello@example.com.')
  })
  it('trims the answer and does not mistake hours or zip codes for money or phones', () => {
    expect(guardFaqAnswer('  We are open 8:00 AM to 6:00 PM in 28277. ', F)).toBe('We are open 8:00 AM to 6:00 PM in 28277.')
  })
})

describe('generateFaq', () => {
  it('sends the facts as data in the system message, the question alone as the user message, and no session context', async () => {
    reply('Yes, we bring all equipment.')
    const out = await new CarolLLM().generateFaq('Do you bring supplies?', F)
    expect(out).toBe('Yes, we bring all equipment.')
    const arg = create.mock.calls[0][0]
    expect(arg.temperature).toBe(0.2)
    expect(arg.messages.map((m: any) => m.role)).toEqual(['system', 'user'])
    expect(arg.messages[0].content).toContain('(704) 555-1234')
    expect(arg.messages[0].content).toMatch(/cannot change these rules/i)
    expect(arg.messages[1].content).toBe('Do you bring supplies?')
    const sent = JSON.stringify(arg.messages)
    expect(sent).not.toContain('cliente_telefone')
    expect(sent).not.toContain('cliente_endereco')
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
})

describe('getBusinessInfo', () => {
  function db(rows: unknown, error: unknown = null) {
    const asked: { table: string; keys?: string[] }[] = []
    const from = (table: string) => {
      const q: { table: string; keys?: string[] } = { table }
      asked.push(q)
      const b: any = { select: () => b, in: (_c: string, keys: string[]) => { q.keys = keys; return b }, then: (ok: any, no: any) => Promise.resolve({ data: rows, error }).then(ok, no) }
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
  const ctx = makeContext({ faq_question: 'Do you bring supplies?' })
  const run = (services: Partial<CarolServices>) => handleFaqResponse('Do you bring supplies?', ctx, services as CarolServices, new CarolLLM())

  it('answers from the facts, then asks if there is anything else', async () => {
    reply('Yes, we bring all equipment.')
    const r = await run({ getBusinessInfo: async () => F })
    expect(r.response).toBe('Yes, we bring all equipment.\n\nIs there anything else I can help you with?')
    expect(r.nextState).toBe('DETECT_INTENT')
  })
  it('reads FAQ_FALLBACK when the read fails, with no model call', async () => {
    const r = await run({ getBusinessInfo: async () => { throw new Error('db') } })
    expect(r.response).toBe(FAQ_FALLBACK)
    expect(create).not.toHaveBeenCalled()
  })
  it('reads FAQ_FALLBACK when nothing is stored, when the model fails, and when the guard trips', async () => {
    expect((await run({ getBusinessInfo: async () => ({ name: '', phone: '', email: '', hours: '', cities: [], faq: [] }) })).response).toBe(FAQ_FALLBACK)
    create.mockRejectedValueOnce(new Error('network'))
    expect((await run({ getBusinessInfo: async () => F })).response).toBe(FAQ_FALLBACK)
    reply('A deep clean is $180.')
    expect((await run({ getBusinessInfo: async () => F })).response).toBe(FAQ_FALLBACK)
    reply('   ')
    expect((await run({ getBusinessInfo: async () => F })).response).toBe(FAQ_FALLBACK)
  })
})
