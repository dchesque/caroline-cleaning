import { defaultLeadContext } from '@/types/lead-chat'

// Mock supabase server module — these helpers are pure but module imports
// pull in the agent which imports the supabase admin client at module load.
jest.mock('@/lib/supabase/server', () => ({
  createAdminClient: () => ({
    from: () => ({
      select: () => ({
        eq: () => ({
          contains: () => ({ limit: async () => ({ data: [], error: null }) }),
          maybeSingle: async () => ({ data: null, error: null }),
        }),
      }),
    }),
  }),
}))

jest.mock('@/lib/ai/openrouter', () => ({
  openrouter: {
    chat: {
      completions: {
        create: jest.fn(async () => ({
          choices: [{ finish_reason: 'stop', message: { content: 'We clean kitchens too.' } }],
          usage: { total_tokens: 1, prompt_tokens: 1, completion_tokens: 1 },
        })),
      },
    },
  },
}))
jest.mock('@/lib/env', () => ({ env: { defaultModel: 'mock-model' } }))
jest.mock('@/lib/services/evolutionService', () => ({ notifyAdmins: jest.fn() }))
jest.mock('@/lib/tracking/server', () => ({ fireServerConversion: jest.fn() }))

import {
  processLeadMessage,
  isClosingSignalForTest,
  looksLikeFalsePromiseForTest,
  isLikelyOffTopicForTest,
  incrementAttemptsForTest,
  nextFieldKeyForTest,
} from '../lead-chat-agent'

describe('looksLikeFalsePromise', () => {
  const fullCtx = {
    ...defaultLeadContext(),
    name: 'John',
    phone: '7045551234',
    zip: '28202',
    zipConfirmed: true,
    address: '123 Main St',
  }

  it('flags goodbye text when all fields present and not saved', () => {
    expect(looksLikeFalsePromiseForTest("Thanks! We'll be in touch soon.", fullCtx)).toBe(true)
  })

  it('does not flag if leadSaved=true', () => {
    expect(looksLikeFalsePromiseForTest("Talk soon!", { ...fullCtx, leadSaved: true })).toBe(false)
  })

  it('does not flag if a field is missing', () => {
    expect(looksLikeFalsePromiseForTest("Talk soon!", { ...fullCtx, address: null })).toBe(false)
  })

  it('flags when the address is not in the context yet but the visitor typed one', () => {
    expect(looksLikeFalsePromiseForTest("Talk soon!", { ...fullCtx, address: null }, true)).toBe(true)
  })

  it('does not flag if zipConfirmed is false even if zip is set', () => {
    expect(looksLikeFalsePromiseForTest("Talk soon!", { ...fullCtx, zipConfirmed: false })).toBe(false)
  })

  it('does not flag normal asking messages', () => {
    expect(looksLikeFalsePromiseForTest("What's your phone number?", fullCtx)).toBe(false)
  })
})

describe('isLikelyOffTopic', () => {
  it('flags arbitrary question when nothing extracted and no tool call', () => {
    expect(isLikelyOffTopicForTest('What is the weather today?', {}, false)).toBe(true)
  })

  it('does not flag when tool was called', () => {
    expect(isLikelyOffTopicForTest('whatever', {}, true)).toBe(false)
  })

  it('does not flag when something was extracted', () => {
    expect(isLikelyOffTopicForTest('John', { name: 'John' }, false)).toBe(false)
  })

  it('does not flag short confirmations', () => {
    expect(isLikelyOffTopicForTest('yes', {}, false)).toBe(false)
    expect(isLikelyOffTopicForTest('ok', {}, false)).toBe(false)
  })

  it('does not flag compound confirmations', () => {
    expect(isLikelyOffTopicForTest('yes please', {}, false)).toBe(false)
    expect(isLikelyOffTopicForTest("that's right", {}, false)).toBe(false)
    expect(isLikelyOffTopicForTest('sounds good', {}, false)).toBe(false)
    expect(isLikelyOffTopicForTest('yeah sure', {}, false)).toBe(false)
  })

  it('does not flag mid-typing digits', () => {
    expect(isLikelyOffTopicForTest('704', {}, false)).toBe(false)
  })
})

describe('nextFieldKey', () => {
  it('returns name when nothing collected', () => {
    expect(nextFieldKeyForTest(defaultLeadContext())).toBe('name')
  })

  it('returns phone after name is set', () => {
    expect(nextFieldKeyForTest({ ...defaultLeadContext(), name: 'John' })).toBe('phone')
  })

  it('returns zip after name+phone are set', () => {
    expect(nextFieldKeyForTest({ ...defaultLeadContext(), name: 'John', phone: '7045551234' })).toBe('zip')
  })

  it('returns address after zip is confirmed', () => {
    expect(
      nextFieldKeyForTest({
        ...defaultLeadContext(),
        name: 'John',
        phone: '7045551234',
        zip: '28202',
        zipConfirmed: true,
      }),
    ).toBe('address')
  })

  it('returns null when all fields collected', () => {
    expect(
      nextFieldKeyForTest({
        ...defaultLeadContext(),
        name: 'John',
        phone: '7045551234',
        zip: '28202',
        zipConfirmed: true,
        address: '123 Main St',
      }),
    ).toBe(null)
  })
})

describe('incrementAttempts', () => {
  const baseCtx = defaultLeadContext()

  it('does nothing when askedField is null', () => {
    const result = incrementAttemptsForTest(baseCtx, baseCtx, null)
    expect(result).toEqual({ name: 0, phone: 0, zip: 0, address: 0 })
  })

  it('does not increment when the asked field was filled this turn', () => {
    const after = { ...baseCtx, name: 'John' }
    const result = incrementAttemptsForTest(baseCtx, after, 'name')
    expect(result).toEqual({ name: 0, phone: 0, zip: 0, address: 0 })
  })

  it('increments only the asked field when still missing', () => {
    const result = incrementAttemptsForTest(baseCtx, baseCtx, 'name')
    expect(result).toEqual({ name: 1, phone: 0, zip: 0, address: 0 })
  })

  it('does not bleed counters across fields (off-topic on name turn does not bump phone)', () => {
    const before = { ...baseCtx, attempts: { name: 2, phone: 0, zip: 0, address: 0 } }
    const result = incrementAttemptsForTest(before, before, 'name')
    expect(result).toEqual({ name: 3, phone: 0, zip: 0, address: 0 })
  })

  it('stops at the schema cap of 100', () => {
    const before = { ...baseCtx, attempts: { name: 100, phone: 0, zip: 0, address: 0 } }
    expect(incrementAttemptsForTest(before, before, 'name').name).toBe(100)
  })

  it('uses zipConfirmed (not zip) to decide if zip is still missing', () => {
    // Customer typed 99999, extraction set zip=null but zipRejected handled it elsewhere.
    // For this test: zip stays unconfirmed, counter should bump.
    const after = { ...baseCtx, zip: null, zipConfirmed: false }
    const result = incrementAttemptsForTest(baseCtx, after, 'zip')
    expect(result).toEqual({ name: 0, phone: 0, zip: 1, address: 0 })
  })
})

describe('isClosingSignal', () => {
  it('detects real closing signals', () => {
    for (const s of ['no', 'No.', 'nope', 'no, thanks', "that's all", 'all set', 'ok bye', 'Goodbye!', 'nothing', 'Nothing, thanks', 'nothing else thanks', 'that’s all']) {
      expect(isClosingSignalForTest(s)).toBe(true)
    }
  })

  it('ignores messages that merely contain or end with a signal', () => {
    for (const s of [
      'Reno',
      'I live in Reno',
      'Do you clean casinos',
      'I have a piano',
      'nothing like a clean home, right?',
      'Is Monday done by noon',
      'none of the bedrooms have carpet',
      'done by noon?',
    ]) {
      expect(isClosingSignalForTest(s)).toBe(false)
    }
  })
})

describe('post-save flow', () => {
  const saved = {
    ...defaultLeadContext(),
    name: 'John Smith',
    phone: '7045551234',
    zip: '28202',
    zipConfirmed: true,
    address: '123 Main St',
    leadSaved: true,
  }
  const send = (message: string, context: typeof saved) =>
    processLeadMessage({ message, sessionId: 's1', history: [], context })

  it('asks the closing question once, then lets the model answer, then closes on "no"', async () => {
    const r1 = await send('Do you clean casinos', saved)
    expect(r1.message).toContain('One more thing')
    expect(r1.context.askedClosingQuestion).toBe(true)

    const r2 = await send('What about ovens?', r1.context)
    expect(r2.message).toBe('We clean kitchens too.')
    expect(r2.message).not.toContain('One more thing')
    expect(r2.context.shouldCloseChat).toBeFalsy()

    const r3 = await send('no', r2.context)
    expect(r3.context.shouldCloseChat).toBe(true)
  })

  it('offers to close once, on the third message, then the model answers again', async () => {
    const r3 = await send('And windows?', { ...saved, askedClosingQuestion: true, postSaveInteractionCount: 2 })
    expect(r3.message).toContain('are we all set for now')
    expect(r3.llmCalls).toHaveLength(0)

    const r4 = await send("yes, we're all set", r3.context)
    expect(r4.message).toBe('We clean kitchens too.')
    expect(r4.llmCalls).toHaveLength(1)
  })

  it('keeps postSaveInteractionCount within the schema cap of 100', async () => {
    const r = await send('hmm', { ...saved, askedClosingQuestion: true, postSaveInteractionCount: 100 })
    expect(r.context.postSaveInteractionCount).toBe(100)
  })
})
