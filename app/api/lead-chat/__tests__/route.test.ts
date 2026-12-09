import { NextRequest } from 'next/server'
import { defaultLeadContext } from '@/types/lead-chat'

jest.mock('@/lib/ai/lead-chat-agent', () => ({
  defaultLeadContext: jest.requireActual('@/types/lead-chat').defaultLeadContext,
  // echoes the context it was given, like every non-closing reply of the real agent
  processLeadMessage: jest.fn(async (r: { context: unknown }) => ({
    message: 'ok', context: r.context, timestamp: 't', llmCalls: [], toolCalls: [],
  })),
}))
jest.mock('nanoid', () => ({ nanoid: () => 'session-1' })) // ESM-only package, Jest cannot load it
jest.mock('@/lib/services/chat-logger', () => ({ chatLogger: { logInteraction: jest.fn(async () => {}) } }))
jest.mock('@/lib/logger', () => ({ logger: { error: jest.fn(), warn: jest.fn(), info: jest.fn() } }))

import { POST } from '../route'

describe('POST /api/lead-chat', () => {
  it('does not let a chat that closed once close again on the next reply', async () => {
    const res = await POST(new NextRequest('http://localhost/api/lead-chat', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        message: 'actually, do you clean ovens?',
        context: { ...defaultLeadContext(), leadSaved: true, askedClosingQuestion: true, shouldCloseChat: true },
      }),
    }))
    const r = await res.json()
    expect(res.status).toBe(200)
    expect(r.context.leadSaved).toBe(true)
    expect(r.context.shouldCloseChat).toBe(false)
  })
})
