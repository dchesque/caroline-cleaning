// Every real model call leaves one record, collected per chat turn. The model client is mocked.

import { CarolLLM } from '../llm'
import { openrouter } from '../openrouter'

jest.mock('../openrouter', () => ({ openrouter: { chat: { completions: { create: jest.fn() } } } }))
jest.mock('@/lib/env', () => ({ env: { defaultModel: 'mock-model' } }))
jest.mock('@/lib/logger', () => ({ logger: { debug: jest.fn(), info: jest.fn(), warn: jest.fn(), error: jest.fn() } }))

const create = openrouter.chat.completions.create as unknown as jest.Mock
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
      // @ts-expect-error -- not a reply key on purpose: a call that is no template must not be recorded either
      await llm.generate('FAQ_FALLBACK', undefined).catch(() => undefined)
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

  // The provider sometimes answers HTTP 200 with an error body: the step must ask again (a counted try), not crash
  it.each([{ error: { message: 'overloaded' } }, { choices: [] }, { choices: null }])(
    'extract on a reply with no choices reads nothing and does not throw: %j', async body => {
      create.mockResolvedValueOnce(body)
      expect((await new CarolLLM().extract('name', 'I am Ann'))?.name ?? null).toBeNull()
      create.mockResolvedValueOnce(body)
      expect(await new CarolLLM().extract('addons_selection', 'the oven')).toBeNull()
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

describe('logs carry lengths and error names: never what the model wrote, never an error message', () => {
  const { logger } = jest.requireMock('@/lib/logger') as { logger: Record<'warn' | 'error', jest.Mock> }
  const logged = () => JSON.stringify([...logger.warn.mock.calls, ...logger.error.mock.calls])
  const PRIVATE = /John|Smith|704|Oak Ave|secret/
  class Timeout extends Error {}

  beforeEach(() => { logger.warn.mockClear(); logger.error.mockClear() })

  it.each([
    ['extract: the reply is not JSON', () => new CarolLLM().extract('name', 'x'), answer('John Smith, 704-555-1234')],
    ['extract: the reply does not fit the schema', () => new CarolLLM().extract('time', 'x'), answer('["John Smith", "9 Oak Ave"]')],
    ['classifyIntent (exact): the reply is not one of the options', () => new CarolLLM().classifyIntent('x', ['yes', 'no'], { exact: true }), answer('John Smith says yes')],
    ['classifyIntent: a fuzzy match', () => new CarolLLM().classifyIntent('x', ['yes', 'no']), answer('yes, John Smith 704-555-1234')],
    ['classifyIntent: the reply is none of the options', () => new CarolLLM().classifyIntent('x', ['yes', 'no']), answer('John Smith 704-555-1234')],
  ])('%s', async (_what, run, reply) => {
    create.mockResolvedValueOnce(reply)
    await run()
    expect(logger.warn.mock.calls.length + logger.error.mock.calls.length).toBe(1)
    expect(logged()).not.toMatch(PRIVATE)
    expect(logged()).toMatch(/replyLength/)
  })

  it.each([
    ['extract', () => new CarolLLM().extract('name', 'x')],
    ['classifyIntent', () => new CarolLLM().classifyIntent('x', ['yes', 'no'])],
    ['generateFaq', () => new CarolLLM().generateFaq('x', facts)],
  ])('%s: a failed call is logged by its error class', async (_what, run) => {
    create.mockRejectedValueOnce(new Timeout('secret: John Smith 704-555-1234'))
    await run()
    expect(logger.error).toHaveBeenCalledTimes(1)
    expect(logged()).toContain('Timeout')
    expect(logged()).not.toMatch(PRIVATE)
  })
})

describe('the time prompt', () => {
  const system = () => create.mock.calls[0][0].messages[0].content as string

  it('lists the open times of the day when the step has them', async () => {
    create.mockResolvedValueOnce(answer('{"time":"14:00"}'))
    expect(await new CarolLLM().extract('time', 'early afternoon is best', { slots: ['10:00', '14:00'] })).toEqual({ time: '14:00' })
    expect(system()).toContain('10:00, 14:00')
  })

  it('names no open time when none was given', async () => {
    create.mockResolvedValueOnce(answer('{"time":"14:00"}'))
    await new CarolLLM().extract('time', '2 in the afternoon')
    expect(system()).not.toMatch(/open times/i)
  })
})
