import { NextRequest } from 'next/server'

const select = jest.fn()
const lt = jest.fn(() => ({ select }))
const gte = jest.fn(() => ({ lt }))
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

  it.each([
    ['winter', '2026-12-01', '2026-12-07', '2026-12-01T05:00:00.000Z', '2026-12-08T05:00:00.000Z'],
    ['summer', '2026-07-01', '2026-07-31', '2026-07-01T04:00:00.000Z', '2026-08-01T04:00:00.000Z'],
    ['crossing the November DST change', '2026-10-31', '2026-11-02', '2026-10-31T04:00:00.000Z', '2026-11-03T05:00:00.000Z'],
  ])('%s: deletes only the New York days and reports rows really deleted', async (_n, f, t, lo, hi) => {
    const res = await call(`?from=${f}&to=${t}`)
    expect(res.status).toBe(200)
    expect(from).toHaveBeenCalledWith('chat_logs')
    expect(gte).toHaveBeenCalledWith('created_at', lo)
    expect(lt).toHaveBeenCalledWith('created_at', hi)
    expect(await res.json()).toEqual({ success: true, deleted: 2 })
  })

  it('database error -> 500, no success', async () => {
    select.mockResolvedValue({ data: null, error: { message: 'boom' } })
    const res = await call('?from=2026-01-01&to=2026-01-31')
    expect(res.status).toBe(500)
  })
})
