import { NextRequest } from 'next/server'
import { notify, reminderWindow, TEMPLATES } from '../notifications'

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
      const q: Mock = {
        select: () => q,
        eq: (c: string, v: string) => {
          if (c === 'id') { delId = v; return q }
          tpl = v; return q
        },
        filter: (_c: string, _o: string, v: string) => { id = v; return q },
        limit: async () =>
          failLookup
            ? { data: null, error: { message: 'boom' } }
            : { data: notificacoes.filter((n) => n.template === tpl && String((n.dados as Row).appointment_id) === id), error: null },
        insert: (row: Row) => {
          const r = { ...row, id: ++seq }
          const ins: Mock = {
            select: () => ins,
            single: async () => {
              // destinatario is NOT NULL in the table
              if (failInsert || !row.destinatario) return { data: null, error: { message: 'boom' } }
              notificacoes.push(r)
              return { data: { id: r.id }, error: null }
            },
          }
          return ins
        },
        delete: () => q,
        then: (res: (r: unknown) => unknown) => {
          if (failDelete) return res({ error: { message: 'boom' } })
          notificacoes = notificacoes.filter((n) => n.id !== delId)
          return res({ error: null })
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
  id: 1, status: 'agendado', tipo: 'regular', horario_inicio: '14:00:00',
  clientes: { nome: 'John Smith', telefone: '9195550100' }, ...over,
})

beforeEach(() => {
  process.env.CRON_SECRET = 'secret'
  visits = []; notificacoes = []; filters = {}; failLookup = failInsert = failDelete = false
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

describe('cron reminders route', () => {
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
    const row = (template: string) => ({ id: ++seq, template, dados: { appointment_id: 1 } })
    notificacoes = [row('owner_reminder'), row('owner_reminder'), row('visit_reminder'), row('visit_reminder')]
    const body = await (await call()).json()
    expect(mockSendSMS).not.toHaveBeenCalled()
    expect(mockNotifyAdmins).not.toHaveBeenCalled()
    expect(body.stats).toMatchObject({ skipped: 2, lookup_failed: 0 })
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
    await call()
    expect(notificacoes).toHaveLength(2)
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
