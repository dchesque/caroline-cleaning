// Every real model call leaves one record, collected per chat turn. The model client is mocked.

import { CarolLLM } from '../llm'
import { openrouter } from '../openrouter'

jest.mock('../openrouter', () => ({ openrouter: { chat: { completions: { create: jest.fn() } } } }))
jest.mock('@/lib/env', () => ({ env: { defaultModel: 'mock-model' } }))
jest.mock('@/lib/logger', () => ({ logger: { debug: jest.fn(), info: jest.fn(), warn: jest.fn(), error: jest.fn() } }))

const create = (openrouter.chat.completions as any).create as jest.Mock
const answer = (content: string, total = 30) => ({
  choices: [{ message: { content } }],
  usage: { total_tokens: total, prompt_tokens: total - 5, completion_tokens: 5 },
})
const facts = { name: 'N', phone: '', email: '', hours: '', cities: [], faq: [] }

beforeEach(() => create.mockReset())

describe('call records', () => {
  it('extract + classifyIntent leave two records, then drainCalls is empty', async () => {
    const llm = new CarolLLM()
    create.mockResolvedValueOnce(answer('{"name":"Ann"}')).mockResolvedValueOnce(answer('yes', 12))
    const calls = await llm.runTurn(async () => {
      await llm.extract('name', 'I am Ann')
      await llm.classifyIntent('yes please', ['yes', 'no'])
      return [llm.drainCalls(), llm.drainCalls()]
    })
    expect(calls[0]).toEqual([
      expect.objectContaining({ type: 'extract', model: 'mock-model', success: true, tokens_used: 30, prompt_tokens: 25, completion_tokens: 5, duration_ms: expect.any(Number) }),
      expect.objectContaining({ type: 'classify', model: 'mock-model', success: true, tokens_used: 12 }),
    ])
    expect(calls[1]).toEqual([])
  })

  it('records generateFaq, but not generate (a pure template)', async () => {
    const llm = new CarolLLM()
    create.mockResolvedValueOnce(answer('We can help.'))
    const calls = await llm.runTurn(async () => {
      await llm.generateFaq('Do you bring supplies?', facts)
      await llm.generate('FAQ_FALLBACK' as any, undefined as any).catch(() => undefined)
      return llm.drainCalls()
    })
    expect(calls.map(c => c.type)).toEqual(['faq'])
  })

  it('a failed call is a record with success false and the error class, never its message or the text', async () => {
    const llm = new CarolLLM()
    class Timeout extends Error {}
    create.mockRejectedValueOnce(new Timeout('secret 704-555-1234'))
    const calls = await llm.runTurn(async () => {
      expect(await llm.extract('phone', 'my number is 704-555-1234')).toBeNull()
      return llm.drainCalls()
    })
    expect(calls).toHaveLength(1)
    expect(calls[0]).toMatchObject({ type: 'extract', success: false, error_code: 'Timeout' })
    expect(JSON.stringify(calls)).not.toMatch(/704|secret|number/)
  })

  it('no usage in the response: no token counts, nothing invented', async () => {
    const llm = new CarolLLM()
    create.mockResolvedValueOnce({ choices: [{ message: { content: '{"name":null}' } }] })
    const [c] = await llm.runTurn(async () => { await llm.extract('name', 'x'); return llm.drainCalls() })
    expect(c.tokens_used).toBeUndefined()
  })

  it('outside a turn nothing is collected and nothing breaks', async () => {
    const llm = new CarolLLM()
    create.mockResolvedValueOnce(answer('{"name":null}'))
    await llm.extract('name', 'x')
    expect(llm.drainCalls()).toEqual([])
  })

  it('two overlapping turns on one CarolLLM each get only their own records', async () => {
    const llm = new CarolLLM()
    const gates: Array<() => void> = []
    create.mockImplementation(() => new Promise(res => gates.push(() => res(answer('{"name":null}')))))
    const turnA = llm.runTurn(async () => {
      await llm.extract('name', 'a1'); await llm.extract('name', 'a2')
      return llm.drainCalls()
    })
    const turnB = llm.runTurn(async () => {
      await llm.extract('phone', 'b1')
      return llm.drainCalls()
    })
    const tick = () => new Promise(r => setImmediate(r))
    await tick(); expect(gates).toHaveLength(2)   // A#1 and B#1 in flight together
    gates[1](); await tick()                        // B ends first
    gates[0](); await tick(); expect(gates).toHaveLength(3)
    gates[2]()
    const [a, b] = await Promise.all([turnA, turnB])
    expect(a.map(c => c.type)).toEqual(['extract', 'extract'])
    expect(b).toHaveLength(1)
  })
})
