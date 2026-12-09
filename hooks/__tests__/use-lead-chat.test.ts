jest.mock('nanoid', () => ({ nanoid: () => 'x' }))
jest.mock('@/components/tracking/tracking-provider', () => ({ useTracking: () => ({}) }))
jest.mock('@/lib/context/business-settings-context', () => ({ useBusinessSettings: () => ({}) }))

import { readStoredLeadSessionForTest as read, buildLeadHistoryForTest as build } from '../use-lead-chat'

const store = (o: Record<string, string>) => ({ getItem: (k: string) => o[k] ?? null })
const msgs = JSON.stringify([{ id: 'a', role: 'user', content: 'hi' }])

describe('readStoredLeadSession', () => {
  it('restores a valid session', () => {
    const r = read(store({ chat_session_lead: 's1', lead_history_v3_s1: msgs, lead_context_v3_s1: '{"name":"Ann"}' }))
    expect(r?.sessionId).toBe('s1')
    expect(r?.messages).toHaveLength(1)
    expect(r?.context).toEqual({ name: 'Ann' })
  })
  it('returns null when nothing is stored', () => {
    expect(read(store({}))).toBeNull()
  })
  it('returns null on malformed JSON, empty or invalid history', () => {
    const base = { chat_session_lead: 's1', lead_context_v3_s1: '{}' }
    expect(read(store({ ...base, lead_history_v3_s1: '{oops' }))).toBeNull()
    expect(read(store({ ...base, lead_history_v3_s1: '[]' }))).toBeNull()
    expect(read(store({ ...base, lead_history_v3_s1: '[{"id":1}]' }))).toBeNull()
  })
  it('returns null when history is valid but context is missing', () => {
    expect(read(store({ chat_session_lead: 's1', lead_history_v3_s1: msgs }))).toBeNull()
  })
  it('returns null for a finished conversation', () => {
    expect(read(store({ chat_session_lead: 's1', lead_history_v3_s1: msgs, lead_context_v3_s1: '{"shouldCloseChat":true}' }))).toBeNull()
  })
})

describe('buildLeadHistory', () => {
  type Msg = Parameters<typeof build>[0][number]
  const m = (id: string, role: Msg['role'], content: string, status: Msg['status'] = 'sent') =>
    ({ id, role, content, timestamp: '', status }) as Msg
  it('drops error, system and synthetic messages', () => {
    const out = build([m('synthetic_1', 'assistant', 'hi'), m('a', 'system', 's'), m('b', 'user', 'x', 'error'), m('c', 'user', 'ok')])
    expect(out).toEqual([{ role: 'user', content: 'ok' }])
  })
  it('cuts items to 2000 chars', () => {
    expect(build([m('a', 'user', 'x'.repeat(2500))])[0].content).toHaveLength(2000)
  })
  it('keeps the last 40', () => {
    const many = Array.from({ length: 50 }, (_, i) => m(`id${i}`, 'user', `${i}`))
    const out = build(many)
    expect(out).toHaveLength(40)
    expect(out[0].content).toBe('10')
  })
})
