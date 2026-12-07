// lib/ai/__tests__/lead-chat-flow.smoke.test.ts
//
// One whole conversation against the real agent, played like the browser does:
// every turn resends the context returned by the previous one plus the growing
// history. The model, Supabase, admin notifications, tracking and env are mocked.

import { defaultLeadContext, type LeadContext } from '@/types/lead-chat'

type MockChoice = {
  finish_reason: 'stop' | 'tool_calls'
  message: {
    content: string | null
    tool_calls?: Array<{ function: { name: string; arguments: string } }>
  }
}

const mockState = {
  llm: [] as MockChoice[],
  inserts: [] as Array<Record<string, unknown>>,
}

jest.mock('@/lib/ai/openrouter', () => ({
  openrouter: {
    chat: {
      completions: {
        create: jest.fn(async () => {
          const choice = mockState.llm.shift()
          if (!choice) throw new Error('No queued LLM response')
          return { choices: [choice], usage: { total_tokens: 1, prompt_tokens: 1, completion_tokens: 1 } }
        }),
      },
    },
  },
}))

jest.mock('@/lib/env', () => ({ env: { defaultModel: 'mock-model' } }))

jest.mock('@/lib/services/evolutionService', () => ({ notifyAdmins: jest.fn() }))

jest.mock('@/lib/tracking/server', () => ({
  fireServerConversion: jest.fn(() => ({ eventId: 'mock-event', eventName: 'Lead' })),
}))

jest.mock('@/lib/supabase/server', () => ({
  createAdminClient: () => ({
    from: () => ({
      select: () => ({
        eq: () => ({
          // ZIP coverage: 29708 is covered, anything else (10001) is not
          contains: (_col: string, zips: string[]) => ({
            limit: async () => ({ data: zips[0] === '29708' ? [{ id: 'area-1' }] : [], error: null }),
          }),
          // phone lookup: .eq('telefone', …).order(…).limit(1).maybeSingle() — no existing row
          order: () => ({ limit: () => ({ maybeSingle: async () => ({ data: null, error: null }) }) }),
        }),
      }),
      insert: (row: Record<string, unknown>) => ({
        select: () => ({
          single: async () => {
            mockState.inserts.push(row)
            return { data: { id: 'lead-1' }, error: null }
          },
        }),
      }),
    }),
  }),
}))

import { processLeadMessage } from '../lead-chat-agent'
import { notifyAdmins } from '@/lib/services/evolutionService'

const text = (content: string): MockChoice => ({ finish_reason: 'stop', message: { content } })

// The model gets name and phone wrong on purpose: the server must use the context's.
const saveCall = (): MockChoice => ({
  finish_reason: 'tool_calls',
  message: {
    content: null,
    tool_calls: [{
      function: {
        name: 'save_lead',
        arguments: JSON.stringify({
          name: 'Maria S.',
          phone: '+1 (704) 555-1234',
          zip: '28202',
          address: '12 Oak St, Fort Mill',
        }),
      },
    }],
  },
})

beforeEach(() => {
  mockState.llm = []
  mockState.inserts = []
  jest.mocked(notifyAdmins).mockClear()
})

it('plays a whole lead conversation, saves once, then closes the chat', async () => {
  let context: LeadContext = defaultLeadContext()
  const history: Array<{ role: 'user' | 'assistant'; content: string }> = []

  // Sends one visitor message like the browser: previous context + history so far.
  async function say(message: string, modelReply?: MockChoice) {
    if (modelReply) mockState.llm.push(modelReply)
    const res = await processLeadMessage({ message, sessionId: 'flow-1', history: [...history], context })
    history.push({ role: 'user', content: message }, { role: 'assistant', content: res.message })
    context = res.context
    return res
  }

  // 1. A greeting is not a name.
  await say('Hi', text('Hi there! What is your name?'))
  expect(context.name).toBeNull()

  // 2. A service request is not a name either.
  await say('Need a deep cleaning', text('Happy to help! What is your name?'))
  expect(context.name).toBeNull()

  // 3. The name is the pending field, so it is taken.
  await say('Maria Silva', text('Nice to meet you, Maria! What is the best phone to reach you?'))
  expect(context.name).toBe('Maria Silva')

  // 4. Nine digits is not a phone.
  await say('704555123', text('Hmm, could you share the full phone number?'))
  expect(context.phone).toBeNull()

  // 5. A formatted phone is stored as 10 digits.
  await say('(704) 555-1234', text('Got it! What is your ZIP code?'))
  expect(context.phone).toBe('7045551234')

  // 6. An uncovered ZIP is refused by the code (no model call) and counted.
  const rejected = await say('10001')
  expect(rejected.message).toMatch(/isn't in our service area/)
  expect(context.zipConfirmed).toBe(false)
  expect(context.zip).toBeNull()
  expect(context.zipRejectedCount).toBe(1)

  // 7. A covered ZIP is confirmed.
  await say('29708', text('Great, we serve that area! What is the street address?'))
  expect(context.zip).toBe('29708')
  expect(context.zipConfirmed).toBe(true)
  expect(context.leadSaved).toBe(false)
  expect(mockState.inserts).toHaveLength(0)

  // 8. The address comes through the tool call; name, phone and ZIP come from the context.
  const saved = await say('12 Oak St, Fort Mill', saveCall())
  expect(saved.message).toMatch(/Perfect, Maria/)
  expect(context.leadSaved).toBe(true)
  expect(context.address).toBe('12 Oak St, Fort Mill')
  expect(mockState.inserts).toHaveLength(1)
  expect(mockState.inserts[0]).toMatchObject({
    nome: 'Maria Silva',
    telefone: '7045551234',
    zip_code: '29708',
    endereco_completo: '12 Oak St, Fort Mill',
    status: 'lead',
    origem: 'lead_chat',
  })
  expect(notifyAdmins).toHaveBeenCalledTimes(1)

  // 9. After the save, a question gets the closing question; nothing is saved again.
  const closing = await say('What time do you open?')
  expect(closing.message).toMatch(/any other questions/)
  expect(context.askedClosingQuestion).toBe(true)
  expect(mockState.inserts).toHaveLength(1)

  // 10. "no" ends the chat.
  await say('no')
  expect(context.shouldCloseChat).toBe(true)
  expect(mockState.inserts).toHaveLength(1)
  expect(notifyAdmins).toHaveBeenCalledTimes(1)
  expect(mockState.llm).toHaveLength(0)
})
