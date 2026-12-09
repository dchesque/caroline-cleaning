// lib/ai/__tests__/lead-chat-flow.smoke.test.ts
//
// First describe: one whole conversation against the real agent, played like the
// browser does (every turn resends the returned context and the growing history).
// Second describe: short single-turn cases for flows the conversation does not walk.
// The model, Supabase, admin notifications, tracking and env are mocked.

import { defaultLeadContext, type LeadContext } from '@/types/lead-chat'

type MockChoice = {
  finish_reason: 'stop' | 'tool_calls'
  message: {
    content: string | null
    tool_calls?: Array<{ function: { name: string; arguments: string } }>
  }
}

// what the mock database returns for a new row (the context schema takes leadId only as a UUID)
const LEAD_ID = '3f2c1d4e-5a6b-4c7d-8e9f-0a1b2c3d4e5f'

const mockState = {
  llm: [] as MockChoice[],
  inserts: [] as Array<{ table: string; row: Record<string, unknown> }>,
  updates: [] as Array<{ table: string; id: unknown; patch: Record<string, unknown> }>,
  // the one row on file; a lookup or an update filters only on the columns it has
  existing: null as { id: string; status: string | null; telefone?: string; origem?: string } | null,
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
    from: (table: string) => ({
      select: () => ({
        eq: (_col: string, val: unknown) => ({
          // ZIP coverage: 29708 and 28202 are covered, anything else (10001) is not
          contains: (_col: string, zips: string[]) => ({
            limit: async () => ({
              data: ['29708', '28202'].includes(zips[0]) ? [{ id: 'area-1' }] : [],
              error: null,
            }),
          }),
          // phone lookup: .eq('telefone', …).is('deleted_at', null).order(…).limit(1).maybeSingle()
          is: () => ({
            order: () => ({
              limit: () => ({
                maybeSingle: async () => {
                  const row = mockState.existing
                  return { data: row && (row.telefone === undefined || row.telefone === val) ? row : null, error: null }
                },
              }),
            }),
          }),
        }),
      }),
      insert: (row: Record<string, unknown>) => ({
        select: () => ({
          single: async () => {
            mockState.inserts.push({ table, row })
            // the next phone lookup finds this row
            mockState.existing = { id: LEAD_ID, status: String(row.status), telefone: String(row.telefone), origem: String(row.origem) }
            return { data: { id: LEAD_ID }, error: null }
          },
        }),
      }),
      update: (patch: Record<string, unknown>) => {
        const where: Record<string, unknown> = {}
        const apply = () => {
          const row = mockState.existing as Record<string, unknown> | null
          const hit = !!row && Object.keys(where).every(col => row[col] === undefined || row[col] === where[col])
          if (hit) Object.assign(row, patch)
          return hit
        }
        const query = {
          eq: (col: string, val: unknown) => {
            if (col === 'id') mockState.updates.push({ table, id: val, patch })
            where[col] = val
            return query
          },
          // .select() after an update: the rows it changed. The patch lands only when every filter matches the row.
          select: async () => ({ data: apply() ? [{ id: where.id }] : [], error: null }),
          // awaited without .select(): same filters, no rows returned
          then: (resolve: (v: unknown) => unknown) => {
            apply()
            return resolve({ data: null, error: null })
          },
        }
        return query
      },
    }),
  }),
}))

import { processLeadMessage } from '../lead-chat-agent'
import { notifyAdmins } from '@/lib/services/evolutionService'
import { fireServerConversion } from '@/lib/tracking/server'
import { LeadContextSchema } from '@/lib/validation/schemas'

const text = (content: string): MockChoice => ({ finish_reason: 'stop', message: { content } })

const saveCall = (args: { name: string; phone: string; zip: string; address: string }): MockChoice => ({
  finish_reason: 'tool_calls',
  message: { content: null, tool_calls: [{ function: { name: 'save_lead', arguments: JSON.stringify(args) } }] },
})

const complete = (overrides: Partial<LeadContext> = {}): LeadContext => ({
  ...defaultLeadContext(),
  name: 'John',
  phone: '7045551234',
  zip: '28202',
  zipConfirmed: true,
  address: '123 Main St',
  ...overrides,
})

beforeEach(() => {
  mockState.llm = []
  mockState.inserts = []
  mockState.updates = []
  mockState.existing = null
  jest.mocked(notifyAdmins).mockClear()
})

describe('whole conversation', () => {
  it('plays a lead from "Hi" to the closed chat, saving once', async () => {
    let context: LeadContext = defaultLeadContext()
    const history: Array<{ role: 'user' | 'assistant'; content: string }> = []

    // Sends one visitor message like the browser: previous context + history so far.
    // Pins the model calls of the turn (0 when the code answers alone) and, for plain text, the reply;
    // a failure names the turn.
    async function say(message: string, modelReply?: MockChoice) {
      if (modelReply) mockState.llm.push(modelReply)
      const res = await processLeadMessage({ message, sessionId: 'flow-1', history: [...history], context })
      try {
        expect(res.llmCalls).toHaveLength(modelReply ? 1 : 0)
        if (modelReply?.message.content) expect(res.message).toBe(modelReply.message.content)
      } catch (err) {
        throw new Error(`turn "${message}": ${(err as Error).message}`)
      }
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

    // 5. A formatted phone is stored as 10 digits, and is on file at once as an incomplete lead.
    await say('(704) 555-1234', text('Got it! What is your ZIP code?'))
    expect(context.phone).toBe('7045551234')
    expect(context.leadId).toBe(LEAD_ID)
    expect(context.leadSaved).toBe(false)
    expect(mockState.inserts).toHaveLength(1)
    expect(mockState.inserts[0].row).toMatchObject({
      nome: 'Maria Silva',
      telefone: '7045551234',
      status: 'lead_incomplete',
      origem: 'lead_chat',
    })
    expect(notifyAdmins).toHaveBeenCalledTimes(1)

    // 6. An uncovered ZIP is refused by the code (no model call) and counted.
    const rejected = await say('10001')
    expect(rejected.message).toMatch(/isn't in our service area/)
    expect(context.zipConfirmed).toBe(false)
    expect(context.zip).toBeNull()
    expect(context.zipRejectedCount).toBe(1)

    // 7. A covered ZIP is confirmed, and goes on the row of step 5 at once: a visitor who leaves
    //    here shows as inside the area.
    await say('29708', text('Great, we serve that area! What is the street address?'))
    expect(context.zip).toBe('29708')
    expect(context.zipConfirmed).toBe(true)
    expect(context.leadSaved).toBe(false)
    expect(mockState.inserts).toHaveLength(1)
    expect(mockState.updates).toEqual([{ table: 'clientes', id: LEAD_ID, patch: { zip_code: '29708' } }])
    expect(mockState.existing).toMatchObject({ id: LEAD_ID, status: 'lead_incomplete', zip_code: '29708' })
    expect(notifyAdmins).toHaveBeenCalledTimes(1)

    // 8. The address comes through the tool call. The model gets name casing, phone and ZIP wrong
    //    on purpose: the saved row must carry the context's values. The save completes the row of
    //    step 5: no second row, no second alert.
    const saved = await say(
      '12 Oak St, Fort Mill',
      saveCall({ name: 'MARIA SILVA', phone: '7045559999', zip: '28202', address: '12 Oak St, Fort Mill' }),
    )
    expect(saved.message).toMatch(/Perfect, Maria!/)
    expect(context.leadSaved).toBe(true)
    expect(context.address).toBe('12 Oak St, Fort Mill')
    expect(mockState.inserts).toHaveLength(1)
    expect(mockState.updates).toHaveLength(2)
    expect(mockState.updates[1]).toMatchObject({
      table: 'clientes',
      id: LEAD_ID,
      patch: { nome: 'Maria Silva', zip_code: '29708', endereco_completo: '12 Oak St, Fort Mill', status: 'lead' },
    })
    expect(saved.conversion).toMatchObject({ eventName: 'Lead' })
    // Meta matches fn against the first name alone
    expect(fireServerConversion).toHaveBeenCalledWith(
      expect.objectContaining({ userData: expect.objectContaining({ first_name: 'Maria', phone: '7045551234' }) }),
    )
    expect(notifyAdmins).toHaveBeenCalledTimes(1)

    // 9. After the save, a question gets the closing question; nothing is saved again.
    const closing = await say('What time do you open?')
    expect(closing.message).toMatch(/any other questions/)
    expect(context.askedClosingQuestion).toBe(true)
    expect(mockState.inserts).toHaveLength(1)
    expect(mockState.updates).toHaveLength(2)

    // 10. "no" ends the chat.
    await say('no')
    expect(context.shouldCloseChat).toBe(true)
    expect(mockState.inserts).toHaveLength(1)
    expect(notifyAdmins).toHaveBeenCalledTimes(1)
    expect(mockState.llm).toHaveLength(0)
  })
})

describe('single-turn flows', () => {
  const run = (message: string, context: LeadContext) =>
    processLeadMessage({ message, sessionId: 's1', history: [], context })

  it('the phone is on file from the turn it arrives, once, when the visitor leaves after it', async () => {
    mockState.llm = [text('Got it! What is your ZIP code?')]
    const first = await run('(704) 555-1234', { ...defaultLeadContext(), name: 'Maria' })
    expect(first.context.leadSaved).toBe(false)
    expect(first.context.leadId).toBe(LEAD_ID)
    expect(mockState.inserts).toHaveLength(1)
    expect(mockState.inserts[0].row).toMatchObject({ nome: 'Maria', telefone: '7045551234', status: 'lead_incomplete' })
    expect(notifyAdmins).toHaveBeenCalledTimes(1)

    // a later turn of the same conversation writes and alerts nothing more
    mockState.llm = [text('No problem! What is your ZIP code?')]
    await run('one sec', first.context)
    expect(mockState.inserts).toHaveLength(1)
    expect(mockState.updates).toHaveLength(0)
    expect(notifyAdmins).toHaveBeenCalledTimes(1)
  })

  // One lead per conversation, the owner told once.
  it('a phone corrected later moves the same row: one row with the new phone, one alert', async () => {
    mockState.llm = [text('Got it! What is your ZIP code?')]
    const first = await run('(704) 555-0101', { ...defaultLeadContext(), name: 'Maria' })
    expect(mockState.existing).toMatchObject({ telefone: '7045550101', status: 'lead_incomplete' })

    mockState.llm = [text('Thanks, fixed. What is your ZIP code?')]
    const second = await run('sorry, wrong number, it is 704-555-0102', first.context)
    expect(second.context).toMatchObject({ phone: '7045550102', leadId: LEAD_ID })
    expect(mockState.inserts).toHaveLength(1)
    expect(mockState.updates).toEqual([
      { table: 'clientes', id: LEAD_ID, patch: expect.objectContaining({ telefone: '7045550102', nome: 'Maria' }) },
    ])
    expect(mockState.existing).toMatchObject({ id: LEAD_ID, telefone: '7045550102', status: 'lead_incomplete' })
    expect(notifyAdmins).toHaveBeenCalledTimes(1)

    // the full save completes that same row: still one row, one alert
    mockState.llm = [saveCall({ name: 'Maria', phone: '7045550102', zip: '28202', address: '123 Main St' })]
    const last = await run('yes', { ...second.context, zip: '28202', zipConfirmed: true, address: '123 Main St' })
    expect(last.context).toMatchObject({ leadSaved: true, leadId: LEAD_ID })
    expect(mockState.inserts).toHaveLength(1)
    expect(mockState.updates[1]).toMatchObject({ id: LEAD_ID, patch: { status: 'lead' } })
    expect(notifyAdmins).toHaveBeenCalledTimes(1)
  })

  it('a corrected phone that is already on file takes the returning path: no second incomplete row', async () => {
    const onFile = { id: 'client-7', status: 'ativo', telefone: '7045550104', origem: 'manual' }
    mockState.existing = onFile
    mockState.llm = [text('Thanks, fixed. What is your ZIP code?')]
    const res = await run('my number is 704-555-0104', { ...defaultLeadContext(), name: 'Maria', phone: '7045550103', leadId: LEAD_ID })
    expect(res.context).toMatchObject({ phone: '7045550104', leadId: 'client-7' })
    expect(mockState.inserts).toHaveLength(0)
    expect(mockState.updates).toHaveLength(0)
    expect(onFile).toEqual({ id: 'client-7', status: 'ativo', telefone: '7045550104', origem: 'manual' })
    expect(notifyAdmins).toHaveBeenCalledWith('newLead', expect.objectContaining({ source: 'Chat (active client)' }))
  })

  // The id comes from the browser: it moves only an incomplete chat lead that holds the old phone.
  it('a row id that is not the incomplete lead of the old phone moves nothing', async () => {
    const other = { id: 'client-8', status: 'ativo', telefone: '7045550105', origem: 'manual' }
    mockState.existing = other
    mockState.llm = [text('Thanks, fixed. What is your ZIP code?')]
    await run('my number is 704-555-0106', { ...defaultLeadContext(), name: 'Maria', phone: '7045550105', leadId: 'client-8' })
    expect(other).toEqual({ id: 'client-8', status: 'ativo', telefone: '7045550105', origem: 'manual' })
    expect(mockState.inserts).toHaveLength(1)
    expect(mockState.inserts[0].row).toMatchObject({ telefone: '7045550106', status: 'lead_incomplete' })
  })

  // Yesterday: phone only, the team called and marked it "contatado". Today the same person finishes the chat.
  it('a phone-only lead already handled that comes back ends with its address and ZIP on the same row', async () => {
    const row = { id: 'old-7', status: 'contatado', telefone: '7045551234', origem: 'lead_chat', nome: 'Chat visitor', zip_code: null, endereco_completo: null }
    mockState.existing = row
    mockState.llm = [text('Got it! What is your ZIP code?')]
    const first = await run('(704) 555-1234', { ...defaultLeadContext(), name: 'Maria' })
    expect(first.context.leadId).toBe('old-7')
    expect(row.status).toBe('lead')
    expect(notifyAdmins).toHaveBeenCalledWith('newLead', expect.objectContaining({ source: 'Chat (returning lead)' }))

    mockState.llm = [saveCall({ name: 'Maria', phone: '7045551234', zip: '28202', address: '123 Main St' })]
    const last = await run('yes', { ...first.context, zip: '28202', zipConfirmed: true })
    expect(last.message).toMatch(/Welcome back, Maria/)
    expect(last.context).toMatchObject({ leadSaved: true, leadId: 'old-7' })
    expect(row).toMatchObject({ status: 'lead', nome: 'Maria', zip_code: '28202', endereco_completo: '123 Main St' })
    expect(mockState.inserts).toHaveLength(0)
    expect(notifyAdmins).toHaveBeenCalledTimes(1)
  })

  // The id comes from the browser: the ZIP lands only on the incomplete chat lead that holds this phone.
  it.each([
    ['a client', { id: 'client-9', status: 'ativo', telefone: '7045551234', origem: 'manual' }],
    ['a lead of another phone', { id: 'client-9', status: 'lead_incomplete', telefone: '7045550000', origem: 'lead_chat' }],
  ])('a confirmed ZIP is not written on a row that is %s', async (_name, row) => {
    mockState.existing = { ...row }
    mockState.llm = [text('Great, we serve that area! What is the street address?')]
    const res = await run('28202', complete({ zip: null, zipConfirmed: false, address: null, leadId: 'client-9' }))
    expect(res.context.zipConfirmed).toBe(true)
    expect(mockState.existing).toEqual(row)
  })

  it('a second uncovered ZIP ends the chat with the phone already on file', async () => {
    const res = await run('10001', complete({ zip: null, zipConfirmed: false, address: null, zipRejectedCount: 1 }))
    expect(res.message).toMatch(/can't help right now/)
    expect(res.context.zipRejectedCount).toBe(2)
    expect(res.llmCalls).toHaveLength(0)
    expect(mockState.inserts).toHaveLength(1)
    expect(mockState.inserts[0].row).toMatchObject({ telefone: '7045551234', status: 'lead_incomplete' })
  })

  it('forces save_lead when the model says goodbye without calling it', async () => {
    mockState.llm = [
      text("Thanks John! We'll be in touch soon."),
      saveCall({ name: 'John', phone: '7045551234', zip: '28202', address: '123 Main St' }),
    ]
    const res = await run('yes', complete())
    expect(res.llmCalls).toHaveLength(2) // the goodbye text, then the forced call
    expect(res.context.leadSaved).toBe(true)
    expect(res.message).toMatch(/Perfect, John/)
    expect(mockState.inserts).toHaveLength(1)
    expect(mockState.updates).toHaveLength(1)
    expect(mockState.updates[0]).toMatchObject({ table: 'clientes', patch: { status: 'lead' } })
    expect(notifyAdmins).toHaveBeenCalledTimes(1)
  })

  // What the browser really sends: the address is in the conversation, never in the context before the save.
  it('forces save_lead when the address was typed but the context does not hold it yet', async () => {
    mockState.llm = [
      text("Thanks John! We'll be in touch soon."),
      saveCall({ name: 'John', phone: '7045551234', zip: '28202', address: '123 Main St' }),
    ]
    const res = await processLeadMessage({
      message: 'yes',
      sessionId: 's1',
      history: [
        { role: 'user', content: '123 Main St' },
        { role: 'assistant', content: 'Got it: 123 Main St. All good?' },
      ],
      context: complete({ address: null }),
    })
    expect(res.llmCalls).toHaveLength(2) // the goodbye text, then the forced call
    expect(res.context.leadSaved).toBe(true)
    expect(res.context.address).toBe('123 Main St')
    expect(res.message).toMatch(/Perfect, John/)
    expect(mockState.updates[0]).toMatchObject({ patch: { status: 'lead', endereco_completo: '123 Main St' } })
  })

  it('does not force save_lead on a goodbye-like word while the address is still missing', async () => {
    mockState.llm = [text('Thanks for reaching out, John! What is the street address?')]
    const res = await run('ok', complete({ address: null }))
    expect(res.llmCalls).toHaveLength(1)
    expect(res.message).toMatch(/street address/)
    expect(res.context.leadSaved).toBe(false)
  })

  it('upgrades a lead_incomplete row instead of inserting', async () => {
    mockState.existing = { id: 'old-id-42', status: 'lead_incomplete' }
    mockState.llm = [saveCall({ name: 'John', phone: '7045551234', zip: '28202', address: '123 Main St' })]
    const res = await run('yes', complete())
    expect(res.context.leadSaved).toBe(true)
    expect(res.context.leadId).toBe('old-id-42')
    expect(res.message).toMatch(/Perfect, John/)
    expect(mockState.inserts).toHaveLength(0)
    expect(mockState.updates).toHaveLength(1)
    expect(mockState.updates[0]).toMatchObject({
      table: 'clientes',
      id: 'old-id-42',
      patch: { status: 'lead', endereco_completo: '123 Main St' },
    })
    expect(notifyAdmins).toHaveBeenCalledTimes(1)
  })

  it('the 5th attempt on the address saves an incomplete lead', async () => {
    mockState.llm = [text('Let me have someone from our team give you a call.')]
    const res = await run(
      'huh?',
      complete({ address: null, attempts: { name: 0, phone: 0, zip: 0, address: 4 } }),
    )
    expect(res.context.attempts.address).toBe(5)
    expect(res.context.leadSaved).toBe(true)
    expect(res.llmCalls[0].prompt_content).toMatch(/## Fallback[^]*do NOT call save_lead/)
    expect(mockState.inserts).toHaveLength(1)
    expect(mockState.inserts[0].table).toBe('clientes')
    expect(mockState.inserts[0].row).toMatchObject({ nome: 'John', telefone: '7045551234', status: 'lead_incomplete' })
  })

  it('does not count an address attempt once the visitor has typed a street address', async () => {
    const ctx = complete({ address: null, attempts: { name: 0, phone: 0, zip: 0, address: 2 } })
    mockState.llm = [text('Just to confirm: 14 Oak St. All good?')]
    const typed = await run("it's 14 Oak St actually", ctx)
    expect(typed.context.attempts.address).toBe(2)

    mockState.llm = [text('Saving now.')]
    const confirmed = await processLeadMessage({
      message: 'yes',
      sessionId: 's1',
      history: [{ role: 'user', content: '12 Oak St' }, { role: 'assistant', content: 'Got it: 12 Oak St?' }],
      context: ctx,
    })
    expect(confirmed.context.attempts.address).toBe(2)
  })

  it("saves the name the visitor typed when the context holds a first message that was not a name", async () => {
    mockState.llm = [saveCall({ name: 'Maria Silva', phone: '7045551234', zip: '28202', address: '123 Main St' })]
    const res = await processLeadMessage({
      message: 'yes',
      sessionId: 's1',
      history: [
        { role: 'user', content: 'Pricing' },
        { role: 'assistant', content: 'What is your name?' },
        { role: 'user', content: 'Maria Silva' },
      ],
      context: complete({ name: 'Pricing' }),
    })
    expect(mockState.updates).toHaveLength(1)
    expect(mockState.updates[0].patch).toMatchObject({ nome: 'Maria Silva', status: 'lead' })
    expect(res.context.name).toBe('Maria Silva')
    expect(res.message).toMatch(/Perfect, Maria!/)
  })

  it('cuts an over-long address from the model so the context still passes the schema', async () => {
    mockState.llm = [saveCall({ name: 'John', phone: '7045551234', zip: '28202', address: '1 Oak St ' + 'x'.repeat(300) })]
    const res = await run('yes', complete({ address: null }))
    expect(res.context.address).toHaveLength(200)
    expect(LeadContextSchema.safeParse(res.context).success).toBe(true)
  })

  it('keeps the off-topic counter within the schema cap of 100', async () => {
    mockState.llm = [text('I only help with cleaning.')]
    const res = await run('whats the weather like?', { ...defaultLeadContext(), offTopicCount: 100 })
    expect(res.context.offTopicCount).toBe(100)
  })

  it('counts an off-topic message and resets on an on-topic one', async () => {
    mockState.llm = [text('I only help with cleaning. What is your name?')]
    const off = await run('whats the weather like?', defaultLeadContext())
    expect(off.context.offTopicCount).toBe(1)

    mockState.llm = [text('Nice to meet you!')]
    const on = await run('John Smith', { ...defaultLeadContext(), offTopicCount: 2 })
    expect(on.context.offTopicCount).toBe(0)
  })

  it('only the asked field gains an attempt, and none when it was filled this turn', async () => {
    mockState.llm = [text("I'm only able to help with cleaning questions. What's your name?")]
    const missed = await run('do you do windows?', defaultLeadContext())
    expect(missed.context.attempts).toEqual({ name: 1, phone: 0, zip: 0, address: 0 })

    mockState.llm = [text('Got it! What is your ZIP?')]
    const filled = await run('7045551234', { ...defaultLeadContext(), name: 'John' })
    expect(filled.context.phone).toBe('7045551234')
    expect(filled.context.attempts.phone).toBe(0)
  })
})
