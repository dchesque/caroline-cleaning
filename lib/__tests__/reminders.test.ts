import { NextRequest } from 'next/server'
import { reminderWindow, TEMPLATES } from '../notifications'

const mockSendSMS = jest.fn()
jest.mock('../twilio', () => ({ sendSMS: (...a: unknown[]) => mockSendSMS(...a) }))
jest.mock('@/lib/logger', () => ({ logger: { info: jest.fn(), warn: jest.fn(), error: jest.fn() } }))

let visits: any[] = []
let notificacoes: any[] = []
let filters: Record<string, unknown> = {}
jest.mock('@/lib/supabase/server', () => ({
  createAdminClient: () => ({
    from: (table: string) => {
      if (table === 'agendamentos') {
        const q: any = {
          select: () => q,
          eq: () => q,
          gte: () => q,
          lte: () => q,
          in: (_c: string, v: string[]) => { filters.status = v; return q },
          neq: (_c: string, v: string) => { filters.notTipo = v; return q },
          then: (res: any) =>
            res({
              data: visits.filter((v) => (filters.status as string[]).includes(v.status) && v.tipo !== filters.notTipo),
              error: null,
            }),
        }
        return q
      }
      let tpl = ''
      let id = ''
      const q: any = {
        select: () => q,
        eq: (_c: string, v: string) => { tpl = v; return q },
        filter: (_c: string, _o: string, v: string) => { id = v; return q },
        maybeSingle: async () => ({
          data: notificacoes.find((n) => n.template === tpl && String(n.dados.appointment_id) === id) ?? null,
          error: null,
        }),
        insert: async (row: any) => { notificacoes.push(row); return { error: null } },
      }
      return q
    },
  }),
}))

import { GET } from '../../app/api/cron/reminders/route'

const call = () =>
  GET(new NextRequest('http://localhost/api/cron/reminders', { headers: { authorization: 'Bearer secret' } }))

const visit = (over: any = {}) => ({
  id: 1, status: 'agendado', tipo: 'regular', horario_inicio: '14:00:00',
  clientes: { nome: 'John Smith', telefone: '9195550100' }, ...over,
})

beforeEach(() => {
  process.env.CRON_SECRET = 'secret'
  process.env.OWNER_PHONE_NUMBER = '9195550199'
  visits = []; notificacoes = []; filters = {}
  mockSendSMS.mockReset().mockResolvedValue({ success: true, messageSid: 'SM1' })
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
    await call()
    expect(mockSendSMS).not.toHaveBeenCalled()
  })
  it('skips deslocamento visits', async () => {
    visits = [visit({ tipo: 'deslocamento' })]
    await call()
    expect(mockSendSMS).not.toHaveBeenCalled()
  })
  it('second run sends nothing, to owner or customer', async () => {
    visits = [visit()]
    await call()
    expect(mockSendSMS).toHaveBeenCalledTimes(2)
    expect(notificacoes.map((n) => n.template).sort()).toEqual(['owner_reminder', 'visit_reminder'])
    await call()
    expect(mockSendSMS).toHaveBeenCalledTimes(2)
  })
})
