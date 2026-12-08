import { NextRequest } from 'next/server'

const select = jest.fn()
const lte = jest.fn(() => ({ select }))
const gte = jest.fn(() => ({ lte }))
const del = jest.fn(() => ({ gte }))
const from = jest.fn(() => ({ delete: del }))
const requireAdmin = jest.fn()

jest.mock('@/lib/supabase/server', () => ({
  requireAdmin: () => requireAdmin(),
  createAdminClient: () => ({ from }),
}))
jest.mock('@/lib/logger', () => ({ logger: { error: jest.fn(), warn: jest.fn(), info: jest.fn() } }))

import { DELETE } from '../route'

const call = (qs: string) =>
  DELETE(new NextRequest(`http://localhost/api/admin/chat-logs/delete-all${qs}`, { method: 'DELETE' }))

beforeEach(() => {
  jest.clearAllMocks()
  requireAdmin.mockResolvedValue({ user: { id: 'u1' } })
  select.mockResolvedValue({ data: [{ id: 'a' }, { id: 'b' }], error: null })
})

describe('DELETE /api/admin/chat-logs/delete-all', () => {
  it('non-admin (requireAdmin returns null) -> 401, no delete', async () => {
    requireAdmin.mockResolvedValue(null)
    const res = await call('?from=2026-01-01&to=2026-01-31')
    expect(res.status).toBe(401)
    expect(del).not.toHaveBeenCalled()
  })

  it.each([
    '',
    '?from=2026-01-01',
    '?to=2026-01-31',
    '?from=2026-1-1&to=2026-01-31',
    '?from=2026-02-30&to=2026-03-01',
    '?from=2026-02-01&to=2026-01-01',
    '?from=2026-01-01T00:00:00Z&to=2026-01-31',
  ])('invalid period %p -> 400, no delete', async (qs) => {
    const res = await call(qs)
    expect(res.status).toBe(400)
    expect(del).not.toHaveBeenCalled()
  })

  it('valid period deletes only that interval and reports rows really deleted', async () => {
    const res = await call('?from=2026-01-01&to=2026-01-31')
    expect(res.status).toBe(200)
    expect(from).toHaveBeenCalledWith('chat_logs')
    expect(gte).toHaveBeenCalledWith('created_at', '2026-01-01')
    expect(lte).toHaveBeenCalledWith('created_at', '2026-01-31T23:59:59.999Z')
    expect(await res.json()).toEqual({ success: true, deleted: 2 })
  })

  it('database error -> 500, no success', async () => {
    select.mockResolvedValue({ data: null, error: { message: 'boom' } })
    const res = await call('?from=2026-01-01&to=2026-01-31')
    expect(res.status).toBe(500)
  })
})
