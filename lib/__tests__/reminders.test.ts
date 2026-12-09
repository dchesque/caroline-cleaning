import { NextRequest } from 'next/server'
import { notify, reminderWindow, TEMPLATES } from '../notifications'
import { logger } from '@/lib/logger'

const mockSendSMS = jest.fn()
jest.mock('../twilio', () => ({ sendSMS: (...a: unknown[]) => mockSendSMS(...a) }))
// The owners' reminder goes by WhatsApp (Evolution), like every other alert. True = it reached someone.
const mockNotifyAdmins = jest.fn()
jest.mock('../services/evolutionService', () => ({ notifyAdmins: (...a: unknown[]) => mockNotifyAdmins(...a) }))
jest.mock('@/lib/logger', () => ({ logger: { info: jest.fn(), warn: jest.fn(), error: jest.fn() } }))

type Row = Record<string, unknown>
type Mock = Record<string, (...args: never[]) => unknown>
let visits: Row[] = []
let notificacoes: Row[] = []
let filters: Record<string, unknown> = {}
let seq = 0
let failLookup = false
let failInsert = false
let failDelete = false
let uniqueIndex = false // true = migration 46 is applied
// The index of migration 46: (visit, start, template), only for rows that carry both the visit and the start.
const indexKey = (n: Row) => {
  const d = (n.dados ?? {}) as Row
  return d.appointment_id != null && d.starts_at != null ? `${n.template}|${d.appointment_id}|${d.starts_at}` : null
}
jest.mock('@/lib/supabase/server', () => ({
  createAdminClient: () => ({
    from: (table: string) => {
      if (table === 'agendamentos') {
        const q: Mock = {
          select: () => q,
          eq: () => q,
          gte: () => q,
          lte: () => q,
          in: (_c: string, v: string[]) => { filters.status = v; return q },
          neq: (_c: string, v: string) => { filters.notTipo = v; return q },
          then: (res: (r: unknown) => unknown) =>
            res({
              data: visits.filter((v) => (filters.status as string[]).includes(v.status as string) && v.tipo !== filters.notTipo),
              error: null,
            }),
        }
        return q
      }
      let tpl = ''
      let id = ''
      let delId: unknown
      let op: 'select' | 'delete' = 'select'
      const q: Mock = {
        select: () => q,
        eq: (c: string, v: string) => {
          if (c === 'id') { delId = v; return q }
          tpl = v; return q
        },
        filter: (_c: string, _o: string, v: string) => { id = v; return q },
        insert: (row: Row) => {
          const ins: Mock = {
            select: () => ins,
            single: async () => {
              // destinatario is NOT NULL in the table
              if (failInsert || !row.destinatario) return { data: null, error: { message: 'boom' } }
              const r = { ...row, id: ++seq, created_at: new Date().toISOString() }
              // what PostgREST answers when the unique index of migration 46 refuses the row
              if (uniqueIndex && indexKey(r) && notificacoes.some((n) => indexKey(n) === indexKey(r))) {
                return {
                  data: null,
                  error: {
                    code: '23505', hint: null, details: 'Key already exists.',
                    message: 'duplicate key value violates unique constraint "uq_notificacoes_reminder_per_visit"',
                  },
                }
              }
              notificacoes.push(r)
              return { data: { id: r.id }, error: null }
            },
          }
          return ins
        },
        delete: () => { op = 'delete'; return q },
        then: (res: (r: unknown) => unknown) => {
          if (op === 'delete') {
            if (failDelete) return res({ error: { message: 'boom' } })
            notificacoes = notificacoes.filter((n) => n.id !== delId)
            return res({ error: null })
          }
          return res(
            failLookup
              ? { data: null, error: { message: 'boom' } }
              : { data: notificacoes.filter((n) => n.template === tpl && String((n.dados as Row).appointment_id) === id), error: null }
          )
        },
      }
      return q
    },
  }),
}))

import { GET } from '../../app/api/cron/reminders/route'

const call = () =>
  GET(new NextRequest('http://localhost/api/cron/reminders', { headers: { authorization: 'Bearer secret' } }))

const visit = (over: Row = {}) => ({
  id: 1, status: 'agendado', tipo: 'regular', data: '2026-12-10', horario_inicio: '14:00:00',
  clientes: { nome: 'John Smith', telefone: '9195550100' }, ...over,
})

beforeEach(() => {
  process.env.CRON_SECRET = 'secret'
  visits = []; notificacoes = []; filters = {}; failLookup = failInsert = failDelete = uniqueIndex = false
  mockSendSMS.mockReset().mockResolvedValue({ success: true, messageSid: 'SM1' })
  mockNotifyAdmins.mockReset().mockResolvedValue(true)
})

describe('reminderWindow', () => {
  it('uses New York time', () => {
    expect(reminderWindow(new Date('2026-12-07T18:30:00Z'))).toEqual({ date: '2026-12-07', from: '14:20:00', to: '14:45:00' })
  })
  it('caps at the end of the day', () => {
    expect(reminderWindow(new Date('2026-12-08T04:00:00Z'))).toEqual({ date: '2026-12-07', from: '23:50:00', to: '23:59:59' })
  })
})

describe('customer templates', () => {
  it('visit_reminder', () => {
    expect(TEMPLATES.visit_reminder({ name: 'John Smith', time: '14:00' })).toBe(
      'Hi John, a reminder from Chesque Premium Cleaning: your cleaning is today at 2:00 PM. See you soon!'
    )
  })
  it('formats date and time from string parts', () => {
    expect(TEMPLATES.appointment_rescheduled({ name: 'Ann Lee', date: '2026-12-14', time: '00:30:00' })).toBe(
      'Hi Ann, your cleaning has been moved to Monday, December 14 at 12:30 AM.'
    )
  })
})

describe.each([['before migration 46', false], ['after migration 46', true]])('cron reminders route, %s', (_label, applied) => {
  beforeEach(() => { uniqueIndex = applied })
  afterEach(() => {
    const lines = JSON.stringify([logger.info, logger.warn, logger.error].flatMap((f) => (f as jest.Mock).mock.calls))
    expect(lines).not.toMatch(/9195550100|John|Smith/)
  })
  it('skips cancelled visits', async () => {
    visits = [visit({ status: 'cancelado' })]
    expect((await call()).status).toBe(200)
    expect(mockSendSMS).not.toHaveBeenCalled()
    expect(mockNotifyAdmins).not.toHaveBeenCalled()
  })
  it('skips deslocamento visits', async () => {
    visits = [visit({ tipo: 'deslocamento' })]
    expect((await call()).status).toBe(200)
    expect(mockSendSMS).not.toHaveBeenCalled()
    expect(mockNotifyAdmins).not.toHaveBeenCalled()
  })
  it('the owners are reminded by WhatsApp, the customer by SMS', async () => {
    visits = [visit()]
    const body = await (await call()).json()
    expect(body.stats).toMatchObject({ sent_to_owner: 1, sent_to_client: 1 })
    expect(mockNotifyAdmins).toHaveBeenCalledWith('ownerReminder', { name: 'John Smith', service: 'regular', time: '14:00' })
    expect(mockSendSMS).toHaveBeenCalledTimes(1)
    expect(mockSendSMS.mock.calls[0][0]).toBe('9195550100')
    expect(notificacoes.find((n) => n.template === 'owner_reminder')).toMatchObject({ canal: 'whatsapp', destinatario: 'admins' })
  })
  it('second run sends nothing, to owner or customer', async () => {
    visits = [visit()]
    await call()
    expect(mockSendSMS).toHaveBeenCalledTimes(1)
    expect(mockNotifyAdmins).toHaveBeenCalledTimes(1)
    expect(notificacoes.map((n) => n.template).sort()).toEqual(['owner_reminder', 'visit_reminder'])
    await call()
    expect(mockSendSMS).toHaveBeenCalledTimes(1)
    expect(mockNotifyAdmins).toHaveBeenCalledTimes(1)
  })
  it('two claim rows for the same visit: counted as already sent, nothing goes out', async () => {
    visits = [visit()]
    const row = (template: string) => ({ id: ++seq, template, dados: { appointment_id: 1, starts_at: '2026-12-10T14:00:00' } })
    notificacoes = [row('owner_reminder'), row('owner_reminder'), row('visit_reminder'), row('visit_reminder')]
    const body = await (await call()).json()
    expect(mockSendSMS).not.toHaveBeenCalled()
    expect(mockNotifyAdmins).not.toHaveBeenCalled()
    expect(body.stats).toMatchObject({ skipped: 2, lookup_failed: 0 })
  })
  it('the claim row carries the visit and the moment it is scheduled for', async () => {
    visits = [visit()]
    await call()
    expect(notificacoes.map((n) => n.dados)).toEqual([
      { appointment_id: 1, starts_at: '2026-12-10T14:00:00', channel: 'whatsapp' },
      { appointment_id: 1, starts_at: '2026-12-10T14:00:00', channel: 'sms' },
    ])
  })
  it('reminded, then moved to tomorrow: reminded again for the new day, once', async () => {
    visits = [visit()]
    await call()
    visits = [visit({ data: '2026-12-11' })]
    expect((await (await call()).json()).stats).toMatchObject({ sent_to_owner: 1, sent_to_client: 1, claim_failed: 0 })
    await call()
    expect(mockSendSMS).toHaveBeenCalledTimes(2)
    expect(mockNotifyAdmins).toHaveBeenCalledTimes(2)
  })
  it('reminded, then moved to another hour the same day: reminded again with the new hour, once', async () => {
    visits = [visit()]
    await call()
    visits = [visit({ horario_inicio: '17:00:00' })]
    await call()
    await call()
    expect(mockSendSMS).toHaveBeenCalledTimes(2)
    expect(mockSendSMS.mock.calls[1][1]).toContain('5:00 PM')
    expect(mockNotifyAdmins).toHaveBeenCalledTimes(2)
    expect(mockNotifyAdmins).toHaveBeenLastCalledWith('ownerReminder', { name: 'John Smith', service: 'regular', time: '17:00' })
  })
  it('moved away and back to the original moment: that moment is not reminded a second time', async () => {
    visits = [visit()]
    await call()
    visits = [visit({ horario_inicio: '14:10:00' })]
    await call()
    visits = [visit()]
    expect((await (await call()).json()).stats).toMatchObject({ sent_to_owner: 0, sent_to_client: 0, skipped: 2 })
    expect(mockSendSMS).toHaveBeenCalledTimes(2)
    expect(mockNotifyAdmins).toHaveBeenCalledTimes(2)
  })
  // Rows written by the route before it stored starts_at: { appointment_id, channel } only.
  const legacy = (template: string, minutesAgo: number) => ({
    id: ++seq, template, dados: { appointment_id: 1, channel: 'sms' }, created_at: new Date(Date.now() - minutesAgo * 60000).toISOString(),
  })
  it('a fresh claim without starts_at (written by the previous version, minutes before the deploy): already sent', async () => {
    visits = [visit()]
    notificacoes = [legacy('owner_reminder', 20), legacy('visit_reminder', 20)]
    expect((await (await call()).json()).stats).toMatchObject({ skipped: 2, sent_to_owner: 0, sent_to_client: 0 })
    expect(mockSendSMS).not.toHaveBeenCalled()
    expect(mockNotifyAdmins).not.toHaveBeenCalled()
  })
  it('an old claim without starts_at does not block the reminder of a visit moved since', async () => {
    visits = [visit()]
    notificacoes = [legacy('owner_reminder', 180), legacy('visit_reminder', 180)]
    expect((await (await call()).json()).stats).toMatchObject({ skipped: 0, sent_to_owner: 1, sent_to_client: 1 })
  })
  it('the owners\' reminder reached nobody: not counted as sent, the claim is removed and the next run tries again; the customer is still reminded', async () => {
    visits = [visit()]
    mockNotifyAdmins.mockResolvedValue(false)
    const body = await (await call()).json()
    expect(body.stats).toMatchObject({ sent_to_owner: 0, sent_to_client: 1, claim_failed: 0 })
    expect(notificacoes.map((n) => n.template)).toEqual(['visit_reminder'])
    mockNotifyAdmins.mockResolvedValue(true)
    expect((await (await call()).json()).stats).toMatchObject({ sent_to_owner: 1, sent_to_client: 0 })
    expect(mockNotifyAdmins).toHaveBeenCalledTimes(2)
    expect(mockSendSMS).toHaveBeenCalledTimes(1)
  })
  it('insert fails: nothing is sent and it is counted', async () => {
    visits = [visit()]
    failInsert = true
    const body = await (await call()).json()
    expect(mockSendSMS).not.toHaveBeenCalled()
    expect(mockNotifyAdmins).not.toHaveBeenCalled()
    expect(body.stats.claim_failed).toBe(2)
  })
  it('SMS fails: the claim is removed so the next run retries', async () => {
    visits = [visit()]
    mockSendSMS.mockResolvedValue({ success: false, error: 'x' })
    await call()
    expect(notificacoes.map((n) => n.template)).toEqual(['owner_reminder'])
    mockSendSMS.mockResolvedValue({ success: true, messageSid: 'SM2' })
    expect((await (await call()).json()).stats).toMatchObject({ sent_to_client: 1, claim_failed: 0 })
    expect(notificacoes).toHaveLength(2)
    await call()
    expect(mockSendSMS).toHaveBeenCalledTimes(2) // failed once, sent once, never again
    expect(mockNotifyAdmins).toHaveBeenCalledTimes(1)
  })
  it('claim removal fails: counted', async () => {
    visits = [visit()]
    mockSendSMS.mockResolvedValue({ success: false, error: 'x' })
    mockNotifyAdmins.mockResolvedValue(false)
    failDelete = true
    const body = await (await call()).json()
    expect(body.stats.claim_release_failed).toBe(2)
  })
  it('failed lookup is counted apart from skipped', async () => {
    visits = [visit()]
    failLookup = true
    const body = await (await call()).json()
    expect(mockSendSMS).not.toHaveBeenCalled()
    expect(mockNotifyAdmins).not.toHaveBeenCalled()
    expect(body.stats).toMatchObject({ lookup_failed: 2, skipped: 0 })
  })
})

describe('two cron runs at the same time', () => {
  const both = async () => Promise.all((await Promise.all([call(), call()])).map((r) => r.json()))
  const total = (bodies: { stats: Record<string, number> }[], k: string) => bodies.reduce((n, b) => n + b.stats[k], 0)

  it('after migration 46: each reminder goes out once; the run that lost the claim counts it as skipped, not as an error', async () => {
    visits = [visit()]
    uniqueIndex = true
    const bodies = await both()
    expect(mockSendSMS).toHaveBeenCalledTimes(1)
    expect(mockNotifyAdmins).toHaveBeenCalledTimes(1)
    expect(notificacoes).toHaveLength(2)
    expect(['sent_to_owner', 'sent_to_client', 'skipped', 'claim_failed'].map((k) => total(bodies, k))).toEqual([1, 1, 2, 0])
  })
  // Pins why the index exists, and proves the two runs above really overlap (both look up before either inserts).
  it('before migration 46 nothing refuses the second claim: both runs send', async () => {
    visits = [visit()]
    await both()
    expect(mockSendSMS).toHaveBeenCalledTimes(2)
    expect(mockNotifyAdmins).toHaveBeenCalledTimes(2)
  })
  it('after migration 46, the same visit at two different moments holds two claims', async () => {
    uniqueIndex = true
    visits = [visit()]
    await call()
    visits = [visit({ data: '2026-12-11' })]
    expect((await both()).map((b) => b.stats.claim_failed)).toEqual([0, 0])
    expect(mockSendSMS).toHaveBeenCalledTimes(2)
    expect(notificacoes).toHaveLength(4)
  })
})

describe('notify never sends a blank date or time', () => {
  it.each(['appointment_created', 'appointment_confirmed', 'appointment_cancelled', 'appointment_rescheduled'] as const)(
    '%s without date or time is not sent',
    async (type) => {
      const r = await notify('9195550100', type, { name: 'Ann Lee', time: '14:00' })
      const r2 = await notify('9195550100', type, { name: 'Ann Lee', date: '2026-12-14' })
      expect(r.success).toBe(false)
      expect(r2.success).toBe(false)
      expect(mockSendSMS).not.toHaveBeenCalled()
    }
  )
  it('visit_reminder without time is not sent', async () => {
    expect((await notify('9195550100', 'visit_reminder', { name: 'Ann' })).success).toBe(false)
    expect(mockSendSMS).not.toHaveBeenCalled()
  })
})
