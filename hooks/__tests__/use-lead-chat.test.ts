jest.mock('nanoid', () => ({ nanoid: () => 'x' }))
jest.mock('@/components/tracking/tracking-provider', () => ({ useTracking: () => ({}) }))

import { readStoredLeadSessionForTest as read } from '../use-lead-chat'

const store = (o: Record<string, string>) => ({ getItem: (k: string) => o[k] ?? null })
const msgs = JSON.stringify([{ id: 'a', role: 'user', content: 'hi' }])

describe('readStoredLeadSession', () => {
  it('restores a valid session', () => {
    const r = read(store({ chat_session_lead: 's1', lead_history_v3_s1: msgs, lead_context_v3_s1: '{"name":"Ann"}' }))
    expect(r?.sessionId).toBe('s1')
    expect(r?.messages).toHaveLength(1)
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
  it('returns null for a finished conversation', () => {
    expect(read(store({ chat_session_lead: 's1', lead_history_v3_s1: msgs, lead_context_v3_s1: '{"shouldCloseChat":true}' }))).toBeNull()
  })
})
