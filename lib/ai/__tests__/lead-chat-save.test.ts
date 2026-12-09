// The browser sends the conversation context with every message, so the save
// functions must revalidate it. Supabase, admin notifications and the model are mocked.

import { defaultLeadContext, type LeadContext } from '@/types/lead-chat'

type MockChoice = {
  finish_reason: 'stop' | 'tool_calls'
  message: { content: string | null; tool_calls?: Array<{ function: { name: string; arguments: string } }> }
}

const mockDb = {
  // the row the phone lookup selects: id, status, endereco_completo
  existing: null as { id: string; status: string | null; endereco_completo?: string | null } | null,
  lookupError: null as { message: string } | null,
  zipError: null as { message: string } | null,
  // what check_zip_code_coverage answers when the first query failed; null: it fails too
  rpcRows: null as Array<{ atendido: boolean; area_id: string | null; area_nome: string | null; taxa_deslocamento: number | null }> | null,
  updateError: null as { message: string } | null,
  insertError: null as { message: string } | null,
  lookups: [] as unknown[],
  lookupShape: [] as unknown[],
  inserts: [] as Array<Record<string, unknown>>,
  updates: [] as Array<Record<string, unknown>>,
  llm: [] as MockChoice[],
}

jest.mock('@/lib/supabase/server', () => ({
  createAdminClient: () => ({
    // check_zip_code_coverage, the fallback of the ZIP check: always one row when it answers
    rpc: async () => (mockDb.rpcRows ? { data: mockDb.rpcRows, error: null } : { data: null, error: mockDb.zipError }),
    from: () => ({
      select: () => ({
        eq: (_col: string, val: unknown) => ({
          contains: (_c: string, zips: string[]) => ({
            // 10001 is the "outside the service area" ZIP in these tests
            limit: async () =>
              mockDb.zipError
                ? { data: null, error: mockDb.zipError }
                : { data: zips[0] === '10001' ? [] : [{ id: 'fake' }], error: null },
          }),
          // phone lookup: .eq('telefone', …).is('deleted_at', null).order(…).limit(1).maybeSingle()
          is: (...live: unknown[]) => ({
            order: (...order: unknown[]) => ({
              limit: (n: number) => ({
                maybeSingle: async () => {
                  mockDb.lookups.push(val)
                  mockDb.lookupShape = [...live, ...order, n]
                  return mockDb.lookupError
                    ? { data: null, error: mockDb.lookupError }
                    : { data: mockDb.existing, error: null }
                },
              }),
            }),
          }),
        }),
      }),
      insert: (row: Record<string, unknown>) => ({
        select: () => ({
          single: async () => {
            // a failed insert stores nothing
            if (mockDb.insertError) return { data: null, error: mockDb.insertError }
            mockDb.inserts.push(row)
            return { data: { id: 'new-1' }, error: null }
          },
        }),
      }),
      // awaited after any number of .eq(), like the real builder
      update: (patch: Record<string, unknown>) => {
        const query = {
          eq: () => query,
          then: (resolve: (v: unknown) => unknown) => {
            mockDb.updates.push(patch)
            return resolve({ data: null, error: mockDb.updateError })
          },
        }
        return query
      },
    }),
  }),
}))

jest.mock('@/lib/services/evolutionService', () => ({ notifyAdmins: jest.fn() }))

jest.mock('@/lib/tracking/server', () => ({
  fireServerConversion: jest.fn(() => ({ eventId: 'mock-event', eventName: 'Lead' })),
}))

jest.mock('@/lib/env', () => ({ env: { defaultModel: 'mock-model' } }))

jest.mock('@/lib/ai/openrouter', () => ({
  openrouter: {
    chat: {
      completions: {
        create: jest.fn(async () => ({ choices: [mockDb.llm.shift()], usage: {} })),
      },
    },
  },
}))

import { processLeadMessage, saveLeadForTest, saveIncompleteLeadForTest } from '../lead-chat-agent'
import { notifyAdmins } from '@/lib/services/evolutionService'

const complete = (overrides: Partial<LeadContext> = {}): LeadContext => ({
  ...defaultLeadContext(),
  name: 'John Smith',
  phone: '7045551234',
  zip: '28202',
  zipConfirmed: true,
  address: '123 Main St',
  ...overrides,
})

// The limiter keeps its counts for the whole file: each test starts two hours later, with every window over.
let clock = Date.now()

beforeEach(() => {
  clock += 2 * 60 * 60_000
  jest.spyOn(Date, 'now').mockReturnValue(clock)
  mockDb.existing = null
  mockDb.lookupError = null
  mockDb.zipError = null
  mockDb.rpcRows = null
  mockDb.updateError = null
  mockDb.insertError = null
  mockDb.lookupShape = []
  mockDb.lookups = []
  mockDb.inserts = []
  mockDb.updates = []
  mockDb.llm = []
  jest.mocked(notifyAdmins).mockClear()
})

describe('saveLead', () => {
  it('refuses a forged zipConfirmed when the ZIP is not covered', async () => {
    const result = await saveLeadForTest(complete({ zip: '10001', zipConfirmed: true }), 's1')
    expect(result).toBeNull()
    expect(mockDb.inserts).toHaveLength(0)
    expect(notifyAdmins).not.toHaveBeenCalled()
  })

  it('does not announce a returning lead when the ZIP is not covered', async () => {
    mockDb.existing = { id: 'old-1', status: 'lead' }
    const result = await saveLeadForTest(complete({ zip: '10001', zipConfirmed: true }), 's1')
    expect(result).toBeNull()
    expect(notifyAdmins).not.toHaveBeenCalled()
  })

  it('stores the phone as 10 digits', async () => {
    const result = await saveLeadForTest(complete({ phone: '+1 (704) 555-1234' }), 's1')
    expect(result).toMatchObject({ id: 'new-1', isNew: true })
    expect(mockDb.lookups).toEqual(['7045551234'])
    expect(mockDb.inserts).toHaveLength(1)
    expect(mockDb.inserts[0]).toMatchObject({ telefone: '7045551234', status: 'lead', origem: 'lead_chat' })
  })

  // 9 digits, and 11 digits that do not start with 1 (the old length check stored the latter)
  it.each(['704555123', '27045551234'])('refuses a phone that does not normalise (%s)', async (phone) => {
    const result = await saveLeadForTest(complete({ phone }), 's1')
    expect(result).toBeNull()
    expect(mockDb.inserts).toHaveLength(0)
    expect(notifyAdmins).not.toHaveBeenCalled()
  })

  it.each(['lead', 'cancelado', 'inativo', 'pausado'])(
    'notifies admins when an existing lead or former client comes back (%s)',
    async (status) => {
      mockDb.existing = { id: 'old-1', status, endereco_completo: '9 Elm St' }
      const result = await saveLeadForTest(complete(), 's1')
      expect(result).toMatchObject({ id: 'old-1', isNew: false })
      expect(notifyAdmins).toHaveBeenCalledTimes(1)
      expect(notifyAdmins).toHaveBeenCalledWith(
        'newLead',
        expect.objectContaining({ source: 'Chat (returning lead)' }),
      )
      expect(mockDb.inserts).toHaveLength(0)
      expect(mockDb.updates).toHaveLength(0)
    },
  )

  // The alert alone can fail in silence: a lead the team had already handled shows as new again.
  it.each(['contatado', 'retorno_futuro', 'descartado'])(
    'puts a handled lead that comes back among the new leads again (%s)',
    async (status) => {
      mockDb.existing = { id: 'old-1', status, endereco_completo: '9 Elm St' }
      const result = await saveLeadForTest(complete(), 's1')
      expect(result).toMatchObject({ id: 'old-1', isNew: false })
      expect(mockDb.updates).toEqual([{ status: 'lead' }])
      expect(mockDb.inserts).toHaveLength(0)
      expect(notifyAdmins).toHaveBeenCalledTimes(1)
      expect(notifyAdmins).toHaveBeenCalledWith('newLead', expect.objectContaining({ source: 'Chat (returning lead)' }))
    },
  )

  // The active client also read "our team will be in touch": somebody has to be told.
  it('tells the admins when an active client writes, and leaves the row alone', async () => {
    mockDb.existing = { id: 'old-2', status: 'ativo' }
    const result = await saveLeadForTest(complete(), 's1')
    expect(result).toMatchObject({ id: 'old-2', isNew: false })
    expect(notifyAdmins).toHaveBeenCalledTimes(1)
    expect(notifyAdmins).toHaveBeenCalledWith('newLead', expect.objectContaining({ source: 'Chat (active client)' }))
    expect(mockDb.inserts).toHaveLength(0)
    expect(mockDb.updates).toHaveLength(0)
  })

  // A lead that had left only the phone and was already handled: what it gives now goes on its row.
  const given = { nome: 'John Smith', zip_code: '28202', endereco_completo: '123 Main St' }

  it.each(['lead', 'contatado', 'retorno_futuro', 'descartado'])(
    'completes a returning lead that has no address on file (%s)',
    async (status) => {
      mockDb.existing = { id: 'old-1', status, endereco_completo: null }
      const result = await saveLeadForTest(complete(), 's1')
      expect(result).toMatchObject({ id: 'old-1', isNew: false })
      expect(mockDb.updates).toEqual(status === 'lead' ? [given] : [given, { status: 'lead' }])
      expect(mockDb.inserts).toHaveLength(0)
      expect(notifyAdmins).toHaveBeenCalledTimes(1)
    },
  )

  it('completes it too when the phone turn of this conversation already reopened and announced it', async () => {
    mockDb.existing = { id: 'old-1', status: 'lead', endereco_completo: '' }
    const result = await saveLeadForTest(complete({ leadId: 'old-1' }), 's1')
    expect(result).toMatchObject({ id: 'old-1', isNew: false })
    expect(mockDb.updates).toEqual([given])
    expect(notifyAdmins).not.toHaveBeenCalled()
  })

  it.each(['ativo', 'inativo', 'cancelado', 'pausado'])('leaves the row of a client alone even without an address (%s)', async (status) => {
    mockDb.existing = { id: 'old-2', status, endereco_completo: null }
    expect(await saveLeadForTest(complete(), 's1')).toMatchObject({ id: 'old-2', isNew: false })
    expect(mockDb.updates).toHaveLength(0)
  })

  it('reports a returning lead whose data could not be written as not saved', async () => {
    mockDb.existing = { id: 'old-1', status: 'lead', endereco_completo: null }
    mockDb.updateError = { message: 'update failed' }
    expect(await saveLeadForTest(complete({ leadId: 'old-1' }), 's1')).toBeNull()
  })

  it('reports a failed lead_incomplete upgrade as not saved', async () => {
    mockDb.existing = { id: 'old-3', status: 'lead_incomplete' }
    mockDb.updateError = { message: 'update failed' }
    expect(await saveLeadForTest(complete(), 's1')).toBeNull()
    expect(notifyAdmins).not.toHaveBeenCalled()
  })
})

describe('phone lookup', () => {
  const saves = [
    ['saveLead', () => saveLeadForTest(complete(), 's1')],
    ['saveIncompleteLead', () => saveIncompleteLeadForTest(complete({ address: null }))],
  ] as const

  it.each(saves)('%s takes the oldest row when two share the phone', async (_name, save) => {
    mockDb.existing = { id: 'old-1', status: 'ativo' }
    expect(await save()).toMatchObject({ id: 'old-1' })
    expect(mockDb.lookupShape).toEqual(['deleted_at', null, 'created_at', { ascending: true }, 1])
    expect(mockDb.inserts).toHaveLength(0)
  })

  it.each(saves)('%s writes nothing when the lookup fails', async (_name, save) => {
    mockDb.lookupError = { message: 'lookup failed' }
    expect(await save()).toBeNull()
    expect(mockDb.inserts).toHaveLength(0)
    expect(notifyAdmins).not.toHaveBeenCalled()
  })
})

describe('saveIncompleteLead', () => {
  it('stores an incomplete lead with status lead_incomplete and a 10-digit phone', async () => {
    const ctx = complete({ phone: '+1 (704) 555-1234', zip: null, zipConfirmed: false, address: null })
    const result = await saveIncompleteLeadForTest(ctx)
    expect(result).toEqual({ id: 'new-1' })
    expect(mockDb.lookups).toEqual(['7045551234'])
    expect(mockDb.inserts).toHaveLength(1)
    expect(mockDb.inserts[0]).toMatchObject({ telefone: '7045551234', status: 'lead_incomplete' })
  })

  it.each(['704555123', '27045551234'])('refuses a phone that does not normalise (%s)', async (phone) => {
    const result = await saveIncompleteLeadForTest(complete({ phone, address: null }))
    expect(result).toBeNull()
    expect(mockDb.inserts).toHaveLength(0)
    expect(notifyAdmins).not.toHaveBeenCalled()
  })

  it('keeps the lead and drops the ZIP when the ZIP is not covered', async () => {
    const ctx = complete({ zip: '10001', address: null, attempts: { name: 0, phone: 0, zip: 0, address: 5 } })
    const result = await saveIncompleteLeadForTest(ctx)
    expect(result).toEqual({ id: 'new-1' })
    expect(mockDb.inserts).toHaveLength(1)
    expect(mockDb.inserts[0]).toMatchObject({ telefone: '7045551234', zip_code: null, status: 'lead_incomplete' })
    expect(notifyAdmins).toHaveBeenCalledTimes(1)
  })

  it('stores a lead that gave only a phone', async () => {
    const result = await saveIncompleteLeadForTest({ ...defaultLeadContext(), phone: '7045551234' })
    expect(result).toEqual({ id: 'new-1' })
    expect(mockDb.inserts[0]).toMatchObject({ nome: 'Chat visitor', telefone: '7045551234', status: 'lead_incomplete' })
  })

  it.each(['cancelado', 'lead'])('notifies admins when an existing row comes back (%s)', async (status) => {
    mockDb.existing = { id: 'old-1', status }
    expect(await saveIncompleteLeadForTest(complete({ address: null }))).toEqual({ id: 'old-1' })
    expect(mockDb.inserts).toHaveLength(0)
    expect(notifyAdmins).toHaveBeenCalledTimes(1)
    expect(notifyAdmins).toHaveBeenCalledWith('newLead', expect.objectContaining({ source: 'Chat (returning lead)' }))
  })

  it('tells the admins when an active client writes', async () => {
    mockDb.existing = { id: 'old-2', status: 'ativo' }
    expect(await saveIncompleteLeadForTest(complete({ address: null }))).toEqual({ id: 'old-2' })
    expect(notifyAdmins).toHaveBeenCalledTimes(1)
    expect(notifyAdmins).toHaveBeenCalledWith('newLead', expect.objectContaining({ source: 'Chat (active client)' }))
    expect(mockDb.updates).toHaveLength(0)
  })

  it('puts a discarded lead that comes back among the new leads again', async () => {
    mockDb.existing = { id: 'old-1', status: 'descartado' }
    expect(await saveIncompleteLeadForTest(complete({ address: null }))).toEqual({ id: 'old-1' })
    expect(mockDb.updates).toEqual([{ status: 'lead' }])
    expect(notifyAdmins).toHaveBeenCalledTimes(1)
  })

  it('still stores a covered ZIP', async () => {
    const result = await saveIncompleteLeadForTest(complete({ address: null }))
    expect(result).toEqual({ id: 'new-1' })
    expect(mockDb.inserts[0]).toMatchObject({ zip_code: '28202', status: 'lead_incomplete' })
    expect(notifyAdmins).toHaveBeenCalledTimes(1)
  })
})

describe('processLeadMessage fallbacks that promise a call', () => {
  const goodbye: MockChoice = { finish_reason: 'stop', message: { content: 'Our team will call you soon!' } }

  it('saves an incomplete lead when the off-topic fallback gets a phone, even without a name', async () => {
    mockDb.llm = [goodbye]
    const result = await processLeadMessage({
      message: '704-555-1234',
      sessionId: 's1',
      history: [],
      context: { ...defaultLeadContext(), name: null, offTopicCount: 3 },
    })
    expect(mockDb.inserts).toHaveLength(1)
    expect(mockDb.inserts[0]).toMatchObject({ nome: 'Chat visitor', telefone: '7045551234', status: 'lead_incomplete' })
    expect(notifyAdmins).toHaveBeenCalledTimes(1)
    expect(result.context.leadSaved).toBe(true)

    // the nameless visitor is not greeted with an empty name afterwards
    const bye = await processLeadMessage({ message: 'no', sessionId: 's1', history: [], context: result.context })
    expect(bye.message).toContain('Thanks for chatting, there!')
  })

  it('saves name and phone after three questions in a row (no attempt counter at 5)', async () => {
    mockDb.llm = [goodbye]
    const result = await processLeadMessage({
      message: 'do you bring supplies?',
      sessionId: 's1',
      history: [],
      context: { ...defaultLeadContext(), name: 'Maria', phone: '7045551234', offTopicCount: 3, attempts: { name: 0, phone: 0, zip: 3, address: 0 } },
    })
    expect(mockDb.inserts).toHaveLength(1)
    expect(mockDb.inserts[0]).toMatchObject({ nome: 'Maria', status: 'lead_incomplete' })
    expect(notifyAdmins).toHaveBeenCalledTimes(1)
    expect(result.context.leadSaved).toBe(true)
    expect(result.llmCalls[0].prompt_content).toMatch(/Off-topic fallback[^]*do NOT call save_lead/)
  })

  it('says goodbye, not a save error, when the model still calls save_lead on the fallback turn', async () => {
    mockDb.llm = [{
      finish_reason: 'tool_calls',
      message: {
        content: null,
        tool_calls: [{
          function: { name: 'save_lead', arguments: JSON.stringify({ name: 'Maria', phone: '7045551234', zip: '', address: '' }) },
        }],
      },
    }]
    const result = await processLeadMessage({
      message: 'do you bring supplies?',
      sessionId: 's1',
      history: [],
      context: { ...defaultLeadContext(), name: 'Maria', phone: '7045551234', offTopicCount: 3 },
    })
    expect(result.message).toMatch(/team will give you a call/)
    expect(result.message).not.toMatch(/one more time|again|once more|service area/)
    expect(mockDb.inserts).toHaveLength(1)
    expect(mockDb.inserts[0]).toMatchObject({ status: 'lead_incomplete' })
    expect(mockDb.updates).toHaveLength(0)
    expect(notifyAdmins).toHaveBeenCalledTimes(1)
    expect(result.context.leadSaved).toBe(true)
  })
})

describe('processLeadMessage when the save is refused', () => {
  const forged = () => complete({ zip: '10001', zipConfirmed: true })
  // The phone is real, so it stays on file as an incomplete lead; the uncovered ZIP and the full lead do not.
  const keptPhoneOnly = () =>
    mockDb.inserts.length === 1 && mockDb.inserts[0].status === 'lead_incomplete' && mockDb.inserts[0].zip_code === null
  const saveCall: MockChoice = {
    finish_reason: 'tool_calls',
    message: {
      content: null,
      tool_calls: [{
        function: {
          name: 'save_lead',
          arguments: JSON.stringify({ name: 'John Smith', phone: '7045551234', zip: '10001', address: '123 Main St' }),
        },
      }],
    },
  }

  it('says it could not save when the model calls save_lead', async () => {
    mockDb.llm = [saveCall]
    const result = await processLeadMessage({ message: 'yes', sessionId: 's1', history: [], context: forged() })
    expect(result.context.leadSaved).toBe(false)
    expect(keptPhoneOnly()).toBe(true)
    expect(result.message).toMatch(/one more time|again|once more/)
  })

  it('says it could not save on the forced save too, instead of the goodbye text', async () => {
    mockDb.llm = [
      { finish_reason: 'stop', message: { content: "Thanks John! We'll be in touch soon." } },
      saveCall,
    ]
    const result = await processLeadMessage({ message: 'yes', sessionId: 's1', history: [], context: forged() })
    expect(result.context.leadSaved).toBe(false)
    expect(keptPhoneOnly()).toBe(true)
    expect(result.message).not.toMatch(/in touch/)
    expect(result.message).toMatch(/one more time|again|once more/)
  })
})

describe('processLeadMessage when the forced save_lead returns no tool call', () => {
  const goodbye: MockChoice = { finish_reason: 'stop', message: { content: "Thanks John! We'll be in touch soon." } }

  it('lets the goodbye stand when the phone is already on file', async () => {
    mockDb.llm = [goodbye, goodbye]
    const result = await processLeadMessage({ message: 'yes', sessionId: 's1', history: [], context: complete() })
    expect(result.llmCalls).toHaveLength(2)
    expect(result.context.leadId).toBe('new-1')
    expect(result.message).toMatch(/in touch/)
  })

  it('says it could not save when nothing is on file', async () => {
    mockDb.lookupError = { message: 'lookup failed' } // the phone could not be put on file either
    mockDb.llm = [goodbye, goodbye]
    const result = await processLeadMessage({ message: 'yes', sessionId: 's1', history: [], context: complete() })
    expect(result.llmCalls).toHaveLength(2)
    expect(result.context.leadId).toBeNull()
    expect(result.context.leadSaved).toBe(false)
    expect(result.message).not.toMatch(/in touch/)
    expect(result.message).toMatch(/one more time|again|once more/)
  })
})

// The context is browser-supplied: one POST with a phone in it is enough to add a lead and alert the owners.
describe('lead writes per IP', () => {
  const goodbye: MockChoice = { finish_reason: 'stop', message: { content: 'Our team will call you soon!' } }
  const post = (phone: string, clientIp?: string) => {
    mockDb.llm = [goodbye]
    return processLeadMessage({
      message: 'hello?',
      sessionId: 's1',
      history: [],
      context: { ...defaultLeadContext(), phone, offTopicCount: 3 },
      browserContext: { clientIp },
    })
  }

  const phoneOf = (i: number) => `70455${String(10000 + i).slice(1)}0`.slice(0, 10)
  const fill = async (ip: string | undefined, count: number, from = 0) => {
    for (let i = from; i < from + count; i++) await post(phoneOf(i), ip)
  }
  const CALM = /not able to take your details in this chat right now/

  // Two ceilings an hour per IP: 3 WhatsApp alerts, 20 new rows. Between them the lead is still saved.
  it('the 4th lead in an hour from one IP is saved without an alert, and the 3rd alert says alerts stop', async () => {
    await fill('203.0.113.7', 3)
    expect(mockDb.inserts).toHaveLength(3)
    expect(notifyAdmins).toHaveBeenCalledTimes(3)
    expect(jest.mocked(notifyAdmins).mock.calls[1][1]).toMatchObject({ source: 'Lead Chat (incomplete)' })
    expect(jest.mocked(notifyAdmins).mock.calls[2][1].source).toMatch(/^Lead Chat \(incomplete\) .*alerts paused.*leads list/)

    const fourth = await post('7045559004', '203.0.113.7')
    expect(mockDb.inserts).toHaveLength(4)
    expect(mockDb.inserts[3]).toMatchObject({ telefone: '7045559004', status: 'lead_incomplete' })
    expect(notifyAdmins).toHaveBeenCalledTimes(3)
    expect(fourth.context).toMatchObject({ leadId: 'new-1', leadSaved: true })

    // another visitor is not affected
    await post('7045559005', '203.0.113.8')
    expect(mockDb.inserts).toHaveLength(5)
    expect(notifyAdmins).toHaveBeenCalledTimes(4)
  })

  it('the 21st lead in an hour from one IP is not saved: one calm final answer, no "saved", and the log shows it', async () => {
    await fill('203.0.113.14', 20)
    expect(mockDb.inserts).toHaveLength(20)

    mockDb.llm = []
    const refused = await processLeadMessage({
      message: '704-555-9021',
      sessionId: 's1',
      history: [],
      context: { ...defaultLeadContext(), name: 'Maria' },
      browserContext: { clientIp: '203.0.113.14' },
    })
    expect(mockDb.inserts).toHaveLength(20)
    expect(refused.message).toMatch(CALM)
    expect(refused.message).not.toMatch(/saved|on file|in touch|reach out|one more time|again|technical|glitch/i)
    expect(refused.context).toMatchObject({ leadId: null, leadSaved: false, shouldCloseChat: true })
    expect(refused.llmCalls).toHaveLength(0)
    expect(refused.toolCalls).toEqual([
      expect.objectContaining({ tool: 'save_lead', success: false, result: { saved: false, reason: 'hourly lead limit' } }),
    ])
  })

  it('a phone already on file does not alert again past the limit', async () => {
    mockDb.existing = { id: 'old-1', status: 'lead', endereco_completo: '9 Elm St' }
    for (let i = 0; i < 5; i++) await post('7045550009', '203.0.113.9')
    expect(notifyAdmins).toHaveBeenCalledTimes(3)
  })

  it('the full save past the alert limit stores the lead without an alert', async () => {
    await fill('203.0.113.10', 3)
    const result = await saveLeadForTest(complete({ phone: '7045559014' }), 's1', { clientIp: '203.0.113.10' })
    expect(result).toMatchObject({ id: 'new-1', isNew: true })
    expect(mockDb.inserts).toHaveLength(4)
    expect(mockDb.inserts[3]).toMatchObject({ telefone: '7045559014', status: 'lead' })
    expect(notifyAdmins).toHaveBeenCalledTimes(3)
  })

  it('the full save past the row limit stores nothing, and save_lead answers calmly instead of asking for the data again', async () => {
    await fill('203.0.113.15', 20)
    expect(await saveLeadForTest(complete({ phone: '7045559015' }), 's1', { clientIp: '203.0.113.15' })).toBe('limited')
    expect(mockDb.inserts).toHaveLength(20)

    // the conversation holds a row id that matches no row (stale or forged), so it reaches save_lead with nothing on file
    mockDb.llm = [{
      finish_reason: 'tool_calls',
      message: {
        content: null,
        tool_calls: [{ function: { name: 'save_lead', arguments: JSON.stringify({ name: 'John Smith', phone: '7045559016', zip: '28202', address: '123 Main St' }) } }],
      },
    }]
    const turn = await processLeadMessage({
      message: 'yes',
      sessionId: 's1',
      history: [],
      context: complete({ phone: '7045559016', leadId: 'stale-row' }),
      browserContext: { clientIp: '203.0.113.15' },
    })
    expect(turn.llmCalls).toHaveLength(1) // the model called save_lead
    expect(turn.message).toMatch(CALM)
    expect(turn.message).not.toMatch(/one more time|once more|saved|in touch/i)
    expect(turn.context).toMatchObject({ leadSaved: false, shouldCloseChat: true })
    expect(turn.toolCalls).toEqual([
      expect.objectContaining({ tool: 'save_lead', success: false, result: { saved: false, reason: 'hourly lead limit' } }),
    ])
    expect(mockDb.inserts).toHaveLength(20)
  })

  it('completing the row of the same conversation does not count', async () => {
    await fill('203.0.113.11', 20)
    mockDb.existing = { id: 'new-1', status: 'lead_incomplete' }
    const result = await saveLeadForTest(complete({ phone: phoneOf(19), leadId: 'new-1' }), 's1', { clientIp: '203.0.113.11' })
    expect(result).toMatchObject({ id: 'new-1', isNew: true })
    expect(mockDb.updates).toHaveLength(1)
  })

  // Only a lead really created counts: a failed write must not use up the limit of the final save.
  it('three failed early inserts leave the final save able to store the lead and alert once', async () => {
    mockDb.insertError = { message: 'db down' }
    for (let i = 0; i < 3; i++) {
      const turn = await post('7045550031', '203.0.113.12')
      expect(turn.context.leadId).toBeNull()
    }
    expect(mockDb.inserts).toHaveLength(0)
    expect(notifyAdmins).not.toHaveBeenCalled()

    mockDb.insertError = null
    const result = await saveLeadForTest(complete({ phone: '7045550031' }), 's1', { clientIp: '203.0.113.12' })
    expect(result).toMatchObject({ id: 'new-1', isNew: true })
    expect(mockDb.inserts).toEqual([expect.objectContaining({ telefone: '7045550031', status: 'lead' })])
    expect(notifyAdmins).toHaveBeenCalledTimes(1)
  })

  // A deploy without TRUST_PROXY=1 knows no IP: still two ceilings, shared and 10x the ones per IP.
  it('without a client IP every visitor shares 30 alerts and 200 rows an hour', async () => {
    for (let i = 0; i < 200; i++) await post(phoneOf(i), i % 2 ? undefined : 'unknown')
    expect(mockDb.inserts).toHaveLength(200)
    expect(notifyAdmins).toHaveBeenCalledTimes(30)

    const refused = await post('7045559298')
    await post('7045559299', 'unknown')
    expect(mockDb.inserts).toHaveLength(200)
    expect(refused.message).toMatch(CALM)
    expect(refused.context).toMatchObject({ leadSaved: false, shouldCloseChat: true })

    // a visitor whose IP is known keeps the own limits
    await post('7045559297', '203.0.113.20')
    expect(mockDb.inserts).toHaveLength(201)
    expect(notifyAdmins).toHaveBeenCalledTimes(31)
  })

  it('a failed early save keeps the row id the conversation already has', async () => {
    mockDb.lookupError = { message: 'db down' }
    mockDb.llm = [{ finish_reason: 'stop', message: { content: 'Got it. What is your ZIP code?' } }]
    const turn = await processLeadMessage({
      message: 'sorry, my number is 704-555-0033',
      sessionId: 's1',
      history: [],
      context: { ...defaultLeadContext(), name: 'John Smith', phone: '7045550032', leadId: 'row-1' },
      browserContext: { clientIp: '203.0.113.13' },
    })
    expect(turn.context.phone).toBe('7045550033')
    expect(turn.context.leadId).toBe('row-1')
  })
})

describe('processLeadMessage when the ZIP check itself fails', () => {
  const zipTurn = (context: LeadContext = complete({ zip: null, zipConfirmed: false, address: null, zipRejectedCount: 1 })) =>
    processLeadMessage({ message: '28202', sessionId: 's1', history: [], context })

  // An error is neither "we serve you" nor "we don't": the contact is kept and the team confirms the area.
  it('keeps the contact and says the team will confirm the area, promising nothing', async () => {
    mockDb.zipError = { message: 'db down' }
    const result = await zipTurn()
    expect(mockDb.inserts).toEqual([expect.objectContaining({ telefone: '7045551234', status: 'lead_incomplete', zip_code: null })])
    expect(result.message).toMatch(/someone from our team will reach out to confirm whether we serve your area/)
    expect(result.message).not.toMatch(/we serve that|service area|can't help|technical issue|glitched/)
    expect(result.context).toMatchObject({ leadId: 'new-1', leadSaved: true, zipConfirmed: false, zip: null, zipRejectedCount: 1 })
    expect(result.llmCalls).toHaveLength(0)
    // the conversation log shows what happened
    expect(result.toolCalls).toEqual([
      expect.objectContaining({ tool: 'save_lead', success: true, result: { id: 'new-1', zipChecked: false } }),
    ])
  })

  it('only asks to try again when the contact is not on file either', async () => {
    mockDb.zipError = { message: 'db down' }
    mockDb.lookupError = { message: 'db down' }
    const result = await zipTurn()
    expect(result.message).toMatch(/technical issue|glitched/)
    expect(result.message).not.toMatch(/I have your|in touch|reach out/)
    expect(result.context).toMatchObject({ leadId: null, leadSaved: false, zipConfirmed: false, zipRejectedCount: 1 })
    expect(result.llmCalls).toHaveLength(0)
  })

  // The fallback function always answers one row: atendido says whether the ZIP is served.
  it('the fallback answering "not served" rejects the ZIP', async () => {
    mockDb.zipError = { message: 'first query failed' }
    mockDb.rpcRows = [{ atendido: false, area_id: null, area_nome: null, taxa_deslocamento: null }]
    const result = await zipTurn()
    expect(result.message).toMatch(/can't help right now/)
    expect(result.context).toMatchObject({ zipConfirmed: false, zip: null, zipRejectedCount: 2, leadSaved: false })
  })

  it('the fallback answering "served" confirms the ZIP', async () => {
    mockDb.zipError = { message: 'first query failed' }
    mockDb.rpcRows = [{ atendido: true, area_id: 'area-1', area_nome: 'Charlotte', taxa_deslocamento: 0 }]
    mockDb.llm = [{ finish_reason: 'stop', message: { content: 'Great! What is the street address?' } }]
    const result = await zipTurn()
    expect(result.context).toMatchObject({ zipConfirmed: true, zip: '28202', zipRejectedCount: 1 })
  })
})
