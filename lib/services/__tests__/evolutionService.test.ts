// lib/services/__tests__/evolutionService.test.ts
// notifyAdmins with Evolution (fetch) and Supabase mocked: what the owners read, and that nothing is ever thrown.

import { notifyAdmins } from '../evolutionService'
import { createAdminClient } from '@/lib/supabase/server'

jest.mock('@/lib/supabase/server', () => ({ createAdminClient: jest.fn() }))
jest.mock('@/lib/logger', () => ({ logger: { debug: jest.fn(), info: jest.fn(), warn: jest.fn(), error: jest.fn() } }))

type Profile = { phone: string | null; sms_notifications: boolean; notification_types: Record<string, boolean> }

const fetchMock = jest.fn()
/** Rows written to any table other than user_profiles. */
let written: Record<string, unknown>[]

function setup(profiles: Profile[] = [], o: { ok?: boolean } = {}) {
  written = []
  ;(createAdminClient as jest.Mock).mockReturnValue({
    from: (table: string) => table === 'user_profiles'
      ? { select: () => ({ in: async () => ({ data: profiles, error: null }) }) }
      : { insert: async (row: Record<string, unknown>) => { written.push({ table, ...row }); return { error: null } } },
  })
  fetchMock.mockResolvedValue({ ok: o.ok ?? true, status: o.ok === false ? 500 : 201 })
}

const sent = () => fetchMock.mock.calls.map(([, init]) => JSON.parse(init.body) as { number: string; text: string })

beforeEach(() => {
  jest.clearAllMocks()
  global.fetch = fetchMock as unknown as typeof fetch
  process.env.EVOLUTION_API_URL = 'http://evolution.test'
  process.env.EVOLUTION_API_KEY = 'test-key'
  process.env.EVOLUTION_INSTANCE_NAME = 'test'
  process.env.EVOLUTION_ADMIN_PHONE = '17045550100'
})

describe('what the owners read', () => {
  it('a visit cancelled in the chat: who, which visit, and the phone to call', async () => {
    setup()
    await notifyAdmins('appointmentCancelled', {
      name: 'Jane Doe', phone: '7045559876', service: 'regular', date: '2026-12-14', time: '14:00', source: 'Carol (chat)',
    })
    expect(sent()).toHaveLength(1)
    const { text } = sent()[0]
    expect(text).toContain('Cancelado')
    for (const part of ['Jane Doe', '7045559876', 'regular', '2026-12-14', '14:00', 'Carol (chat)']) expect(text).toContain(part)
  })

  it('a visit moved in the chat: the old day and time, and the new ones', async () => {
    setup()
    await notifyAdmins('appointmentRescheduled', {
      name: 'Jane Doe', phone: '7045559876', service: 'regular', old_date: '2026-12-14', old_time: '14:00', date: '2026-12-16', time: '10:00',
    })
    const { text } = sent()[0]
    expect(text).toContain('*De:* 2026-12-14 14:00')
    expect(text).toContain('*Para:* 2026-12-16 10:00')
    expect(text).toContain('Jane Doe')
  })

  it('a call-back request: the phone to call and when, with the name when there is one', async () => {
    setup()
    await notifyAdmins('callbackRequested', { name: 'Jane Doe', phone: '7045559876', time: '15:00' })
    await notifyAdmins('callbackRequested', { name: null, phone: '7045551234', time: null })
    const [timed, open] = sent().map(m => m.text)
    for (const part of ['Ligação', 'Jane Doe', '7045559876', '15:00']) expect(timed).toContain(part)
    expect(open).toContain('7045551234')
    expect(open).toContain('qualquer horário')
    expect(open).not.toMatch(/null|undefined|N\/A/)
  })

  it('a new visit says where it came from when the caller tells', async () => {
    setup()
    await notifyAdmins('newAppointment', { name: 'Jane Doe', service: 'regular', date: '2026-12-16', time: '10:00', source: 'Carol (chat)' })
    expect(sent()[0].text).toContain('*Origem:* Carol (chat)')
  })
})
