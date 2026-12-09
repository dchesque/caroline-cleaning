import { NextRequest } from 'next/server'

const exchangeCodeForSession = jest.fn()

jest.mock('@/lib/supabase/server', () => ({
  createClient: async () => ({ auth: { exchangeCodeForSession } }),
}))

import { GET } from '../route'

const req = (query = '') => new NextRequest(`http://0.0.0.0:3000/auth/callback${query}`)
const location = (res: Response) => res.headers.get('location')

describe('GET /auth/callback', () => {
  const original = process.env.NEXT_PUBLIC_APP_URL

  beforeEach(() => {
    jest.clearAllMocks()
    process.env.NEXT_PUBLIC_APP_URL = 'https://example.test'
    exchangeCodeForSession.mockResolvedValue({ error: null })
  })

  afterAll(() => {
    if (original === undefined) delete process.env.NEXT_PUBLIC_APP_URL
    else process.env.NEXT_PUBLIC_APP_URL = original
  })

  it('redirects to the public origin when there is no code', async () => {
    expect(location(await GET(req()))).toBe('https://example.test/login?error=recovery_expired')
  })

  it('redirects to the public origin when the code exchange fails', async () => {
    exchangeCodeForSession.mockResolvedValue({ error: new Error('bad') })
    expect(location(await GET(req('?code=abc')))).toBe('https://example.test/login?error=recovery_expired')
  })

  it('ignores an absolute next pointing to another host', async () => {
    const res = await GET(req('?code=abc&next=https://evil.test/x'))
    expect(location(res)).toBe('https://example.test/admin')
  })

  it.each(['//evil.test', '/\\evil.test'])('rejects next=%s', async (next) => {
    const res = await GET(req(`?code=abc&next=${encodeURIComponent(next)}`))
    expect(location(res)).toBe('https://example.test/admin')
  })

  it.each(['%09', '%0A', '%0D'])('rejects next with control char %s between slashes', async (ch) => {
    const res = await GET(req(`?code=abc&next=%2F${ch}%2Fevil.test`))
    expect(new URL(location(res)!).host).toBe('example.test')
    expect(location(res)).toBe('https://example.test/admin')
  })

  it('uses only the origin of an env value that carries a path', async () => {
    process.env.NEXT_PUBLIC_APP_URL = 'https://example.test//base/'
    expect(location(await GET(req()))).toBe('https://example.test/login?error=recovery_expired')
  })

  it('falls back to the request origin when the env is not a valid URL', async () => {
    process.env.NEXT_PUBLIC_APP_URL = 'not a url'
    expect(location(await GET(req()))).toBe('http://0.0.0.0:3000/login?error=recovery_expired')
  })

  it('honours a valid relative next', async () => {
    const res = await GET(req('?code=abc&next=/admin/clientes'))
    expect(location(res)).toBe('https://example.test/admin/clientes')
  })

  it('strips a trailing slash from the env origin', async () => {
    process.env.NEXT_PUBLIC_APP_URL = 'https://example.test/'
    expect(location(await GET(req()))).toBe('https://example.test/login?error=recovery_expired')
  })

  it('falls back to the request origin when the env is unset or empty', async () => {
    delete process.env.NEXT_PUBLIC_APP_URL
    expect(location(await GET(req()))).toBe('http://0.0.0.0:3000/login?error=recovery_expired')
    process.env.NEXT_PUBLIC_APP_URL = ''
    expect(location(await GET(req()))).toBe('http://0.0.0.0:3000/login?error=recovery_expired')
  })
})
