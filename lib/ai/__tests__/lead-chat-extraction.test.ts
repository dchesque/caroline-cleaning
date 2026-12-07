import { extractPartialContextForTest, reconcileToolArgsForTest } from '../lead-chat-agent'
import { defaultLeadContext } from '@/types/lead-chat'

jest.mock('@/lib/supabase/server', () => ({
  createAdminClient: () => ({
    from: () => ({
      select: () => ({
        eq: () => ({
          contains: (_col: string, zips: string[]) => ({
            // 10001 is the "outside the service area" ZIP in these tests
            limit: async () => ({ data: zips[0] === '10001' ? [] : [{ id: 'fake' }], error: null }),
          }),
        }),
      }),
    }),
  }),
}))

describe('extractPartialContext — name', () => {
  const empty = defaultLeadContext()

  it('extracts a single first name', async () => {
    const { updates } = await extractPartialContextForTest([], 'John', empty)
    expect(updates.name).toBe('John')
  })

  it('extracts a two-word name', async () => {
    const { updates } = await extractPartialContextForTest([], 'John Smith', empty)
    expect(updates.name).toBe('John Smith')
  })

  it('extracts hyphenated names', async () => {
    const { updates } = await extractPartialContextForTest([], 'Maria-José Silva', empty)
    expect(updates.name).toBe('Maria-José Silva')
  })

  it('extracts apostrophe names', async () => {
    const { updates } = await extractPartialContextForTest([], "Sean O'Brien", empty)
    expect(updates.name).toBe("Sean O'Brien")
  })

  it('does not extract filler words', async () => {
    const { updates } = await extractPartialContextForTest([], 'yes', empty)
    expect(updates.name).toBeUndefined()
  })

  it('extracts the name from "my name is X"', async () => {
    const { updates } = await extractPartialContextForTest([], 'my name is John', empty)
    expect(updates.name).toBe('John')
  })

  it('does not overwrite existing name', async () => {
    const ctx = { ...empty, name: 'John' }
    const { updates } = await extractPartialContextForTest([], 'Smith', ctx)
    expect(updates.name).toBeUndefined()
  })
})

describe('extractPartialContext — phone', () => {
  const empty = defaultLeadContext()

  it('extracts 10-digit phone', async () => {
    const { updates } = await extractPartialContextForTest([], '7045551234', empty)
    expect(updates.phone).toBe('7045551234')
  })

  it('extracts 10-digit phone with formatting', async () => {
    const { updates } = await extractPartialContextForTest([], '(704) 555-1234', empty)
    expect(updates.phone).toBe('7045551234')
  })

  it('extracts 11-digit phone (with country code)', async () => {
    const { updates } = await extractPartialContextForTest([], '17045551234', empty)
    expect(updates.phone).toBe('7045551234')
  })

  it('does not extract short numbers', async () => {
    const { updates } = await extractPartialContextForTest([], '12345', empty)
    expect(updates.phone).toBeUndefined()
  })
})

describe('extractPartialContext — zip', () => {
  const empty = defaultLeadContext()

  it('extracts a 5-digit zip', async () => {
    const { updates } = await extractPartialContextForTest([], '28202', empty)
    expect(updates.zip).toBe('28202')
  })

  it('does not extract 4 digits', async () => {
    const { updates } = await extractPartialContextForTest([], '2820', empty)
    expect(updates.zip).toBeUndefined()
  })
})

describe('extractPartialContext — zip rejection', () => {
  beforeEach(() => {
    jest.resetModules()
  })

  it('returns zipRejected=true when zip is not covered', async () => {
    jest.doMock('@/lib/supabase/server', () => ({
      createAdminClient: () => ({
        from: () => ({
          select: () => ({
            eq: () => ({
              contains: () => ({
                limit: async () => ({ data: [], error: null }),
              }),
            }),
          }),
        }),
      }),
    }))
    const { extractPartialContextForTest: ext } = await import('../lead-chat-agent')
    const empty = defaultLeadContext()
    const { updates, zipRejected } = await ext([], '99999', empty)
    expect(zipRejected).toBe(true)
    expect(updates.zip).toBeUndefined()
    expect(updates.zipConfirmed).toBeUndefined()
  })
})

describe('extractPartialContext — corrected ZIP, phrases, names, phones', () => {
  const base = defaultLeadContext()
  const named = { ...base, name: 'Ana' }
  const extract = extractPartialContextForTest

  it('accepts a corrected ZIP', async () => {
    const r = await extract([{ role: 'user', content: '10001' }], '29708', base)
    expect(r.updates).toMatchObject({ zip: '29708', zipConfirmed: true })
    expect(r.zipRejected).toBe(false)
  })

  it('does not re-evaluate an older ZIP after the most recent one', async () => {
    const r = await extract([{ role: 'user', content: '29708' }], '10001', base)
    expect(r.zipRejected).toBe(true)
    expect(r.updates.zip).toBeUndefined()
  })

  it.each(['Need a deep cleaning', 'Do you clean windows', 'How much does it cost', 'Good morning', 'What areas do you serve'])(
    'does not take "%s" as a name',
    async (s) => {
      expect((await extract([], s, base)).updates.name).toBeUndefined()
    },
  )

  it.each(['Pricing', 'Hola', 'Oi', 'Olá', 'Bom dia', 'Boa tarde', 'Buenas tardes', 'Estimate', 'Just browsing', "I'm interested"])(
    'does not take the opener "%s" as a name',
    async (s) => {
      expect((await extract([], s, base)).updates.name).toBeUndefined()
    },
  )

  it('keeps Portuguese surnames that look like greeting words', async () => {
    expect((await extract([], 'Ana Dias', base)).updates.name).toBe('Ana Dias')
    expect((await extract([], 'my name is Maria Dias', base)).updates.name).toBe('Maria Dias')
  })

  it('extracts real names, keeping accents, hyphens and apostrophes', async () => {
    expect((await extract([], 'Maria', base)).updates.name).toBe('Maria')
    expect((await extract([], 'José Álvarez', base)).updates.name).toBe('José Álvarez')
    expect((await extract([], "Mary-Ann O'Neil", base)).updates.name).toBe("Mary-Ann O'Neil")
    expect((await extract([], 'my name is John Smith', base)).updates.name).toBe('John Smith')
  })

  it('bare phrase is a name only when name is the requested field', async () => {
    expect((await extract([], 'Charlotte', { ...base, name: 'Ana' })).updates.name).toBeUndefined()
  })

  it('bare phrase is not a name when it is a question', async () => {
    expect((await extract([], 'Maria?', base)).updates.name).toBeUndefined()
  })

  it('bare phrase in history is not a name', async () => {
    expect((await extract([{ role: 'user', content: 'Charlotte' }], '7045551234', base)).updates.name).toBeUndefined()
  })

  it("rejects \"I'm looking for a cleaner\"", async () => {
    expect((await extract([], "I'm looking for a cleaner", base)).updates.name).toBeUndefined()
  })

  it('cuts the explicit capture at " and "', async () => {
    expect((await extract([], "I'm Maria and I need a cleaning", base)).updates.name).toBe('Maria')
    expect((await extract([], "I'm Maria", base)).updates.name).toBe('Maria')
    expect((await extract([], 'my name is John Smith and I need a quote', base)).updates.name).toBe('John Smith')
  })

  it('weak pattern with lowercase name works when name is pending (kept as typed)', async () => {
    expect((await extract([], "i'm maria", base)).updates.name).toBe('maria')
  })

  it('weak pattern, not pending and not capitalised, yields no name', async () => {
    expect((await extract([], "it's urgent", named)).updates.name).toBeUndefined()
  })

  it('accepts the curly apostrophe', async () => {
    expect((await extract([], 'I’m José', base)).updates.name).toBe('José')
  })

  it('extracts a phone inside a sentence', async () => {
    expect((await extract([], 'call me at +1 (704) 555-1234 after 5', named)).updates.phone).toBe('7045551234')
  })

  it('rejects a 9-digit phone', async () => {
    expect((await extract([], '704555123', named)).updates.phone).toBeUndefined()
  })

  it('replaces the phone when corrected and lead not saved', async () => {
    const ctx = { ...named, phone: '7045551234' }
    expect((await extract([], 'sorry, it is 704-555-9999', ctx)).updates.phone).toBe('7045559999')
  })

  it('does not replace the phone once the lead is saved', async () => {
    const ctx = { ...named, phone: '7045551234', leadSaved: true }
    expect((await extract([], '704-555-9999', ctx)).updates.phone).toBeUndefined()
  })
})

describe('extractPartialContext — fix round 1', () => {
  const base = defaultLeadContext()
  const named = { ...base, name: 'Ana' }
  const extract = extractPartialContextForTest
  const user = (content: string) => ({ role: 'user' as const, content })
  const address = '12345 Providence Rd, Charlotte NC 28277'

  it('an address does not overwrite a phone already set', async () => {
    const ctx = { ...named, phone: '7045551234' }
    expect((await extract([], address, ctx)).updates.phone).toBeUndefined()
    expect((await extract([], '10510 Park Rd Apt 3, Charlotte NC 28210', ctx)).updates.phone).toBeUndefined()
  })

  it('an address is not taken as a phone when none is set', async () => {
    expect((await extract([], address, named)).updates.phone).toBeUndefined()
  })

  it('an old rejected ZIP is not rejected again', async () => {
    const r = await extract([user('10001')], 'what areas do you serve?', base)
    expect(r.zipRejected).toBe(false)
    expect(r.updates.zip).toBeUndefined()
  })

  it('the current uncovered ZIP is rejected', async () => {
    expect((await extract([], '10001', base)).zipRejected).toBe(true)
  })

  it('names without apostrophe', async () => {
    expect((await extract([], 'im maria', base)).updates.name).toBe('maria')
    expect((await extract([], 'Im Maria', base)).updates.name).toBe('Maria')
    expect((await extract([], 'im looking for a cleaner', base)).updates.name).toBeUndefined()
  })

  it('names in history', async () => {
    expect((await extract([user("it's urgent")], 'ok', base)).updates.name).toBeUndefined()
    expect((await extract([user("It's Maria")], 'ok', base)).updates.name).toBe('Maria')
    expect((await extract([user('my name is John Smith')], 'ok', base)).updates.name).toBe('John Smith')
  })

  it('keeps only the leading name characters', async () => {
    expect((await extract([], 'my name is Maria 😊', base)).updates.name).toBe('Maria')
    expect((await extract([], "I'm Maria 🙂", base)).updates.name).toBe('Maria')
    expect((await extract([], 'my name is John Smith 704-555-1234', base)).updates.name).toBe('John Smith')
    expect((await extract([], 'Nguyễn', base)).updates.name).toBe('Nguyễn')
  })
})

describe('reconcileToolArgs — phone', () => {
  const base = defaultLeadContext()
  const args = { name: 'Ana', phone: '(704) 555-9999', zip: '28202', address: 'x' }

  it('a valid context phone beats the model phone', () => {
    expect(reconcileToolArgsForTest(args, {}, { ...base, phone: '7045551234' }).phone).toBe('7045551234')
  })

  it('an invalid or empty context phone falls back to the model phone, normalised', () => {
    expect(reconcileToolArgsForTest(args, {}, { ...base, phone: '12345' }).phone).toBe('7045559999')
    expect(reconcileToolArgsForTest(args, {}, base).phone).toBe('7045559999')
  })

  it('neither valid gives an empty phone', () => {
    expect(reconcileToolArgsForTest({ ...args, phone: '123' }, {}, { ...base, phone: '12345' }).phone).toBe('')
  })
})

describe('reconcileToolArgs — name', () => {
  const base = defaultLeadContext()
  const args = { name: 'MARIA SILVA', phone: '7045551234', zip: '28202', address: 'x' }

  it("the visitor's casing beats the model's", () => {
    expect(reconcileToolArgsForTest(args, {}, { ...base, name: 'Maria Silva' }).name).toBe('Maria Silva')
  })

  it("keeps the model's name when the context has none", () => {
    expect(reconcileToolArgsForTest(args, {}, base).name).toBe('MARIA SILVA')
  })

  const maria = { ...args, name: 'Maria Silva' }

  it("the model's name wins over a different context name when the visitor typed it", () => {
    const typed = ['Pricing', 'my name is maria silva']
    expect(reconcileToolArgsForTest(maria, {}, { ...base, name: 'Pricing' }, typed).name).toBe('Maria Silva')
  })

  it('the context name wins over a name the visitor never typed', () => {
    expect(reconcileToolArgsForTest(maria, {}, { ...base, name: 'Ana' }, ['Ana', 'yes']).name).toBe('Ana')
  })

  it("the context name wins when the model's name is only a part of it", () => {
    const first = { ...args, name: 'Maria' }
    expect(reconcileToolArgsForTest(first, {}, { ...base, name: 'Maria Silva' }, ['Maria Silva']).name).toBe('Maria Silva')
  })

  it('cuts name and address from the model to 200 characters', () => {
    const long = reconcileToolArgsForTest({ ...args, name: 'n'.repeat(300), address: 'a'.repeat(300) }, {}, base)
    expect(long.name).toHaveLength(200)
    expect(long.address).toHaveLength(200)
  })
})
