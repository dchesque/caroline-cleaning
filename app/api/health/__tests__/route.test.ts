import { GET } from '../route'

describe('GET /api/health', () => {
    const saved = { ...process.env }
    afterEach(() => { process.env = { ...saved } })

    it('is healthy when the build-time Supabase values are present', async () => {
        process.env.NEXT_PUBLIC_SUPABASE_URL = 'http://x.test'
        process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY = 'anon'
        expect((await GET()).status).toBe(200)
    })

    it('is unhealthy (503) when an image was built without them', async () => {
        process.env.NEXT_PUBLIC_SUPABASE_URL = ''
        process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY = 'anon'
        const res = await GET()
        expect(res.status).toBe(503)
        expect((await res.json()).status).toBe('unhealthy')
    })
})
