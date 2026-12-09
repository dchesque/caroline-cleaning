const mockSelect = jest.fn()
const mockCached: jest.Mock[] = []
const mockCacheTags: (string[] | undefined)[] = []
jest.mock('next/cache', () => ({
    unstable_cache: (fn: (...args: unknown[]) => unknown, _key: string[], options?: { tags?: string[] }) => {
        const cached = jest.fn(fn)
        mockCached.push(cached)
        mockCacheTags.push(options?.tags)
        return cached
    },
    revalidateTag: jest.fn(),
    revalidatePath: jest.fn(),
}))
jest.mock('@/lib/supabase/static', () => ({ createStaticClient: () => ({ from: () => ({ select: mockSelect }) }) }))
jest.mock('@/lib/supabase/client', () => ({ createClient: jest.fn() }))
jest.mock('@/lib/supabase/server', () => ({ requireAdmin: jest.fn().mockResolvedValue({}) })) // revalidateLandingPage checks the caller
jest.mock('@/lib/logger', () => ({ logger: { error: jest.fn() } }))

import { revalidateTag } from 'next/cache'
import { getBusinessSettingsServer } from '@/lib/business-config-server'
import { DEFAULT_SETTINGS } from '@/lib/business-config'
import { revalidateLandingPage } from '@/lib/actions/revalidate'
import { logger } from '@/lib/logger'

describe('revalidateLandingPage', () => {
    it('drops the tag that every cached public read carries, so an admin save shows at once', async () => {
        await revalidateLandingPage()
        expect(revalidateTag).toHaveBeenCalledWith('public-config')
        expect(mockCacheTags).toHaveLength(4)
        for (const tags of mockCacheTags) expect(tags).toContain('public-config')
    })
})

describe('getBusinessSettingsServer', () => {
    it('returns the stored settings', async () => {
        mockSelect.mockResolvedValueOnce({ data: [{ chave: 'empresa_telefone', valor: '8037921351' }], error: null })
        expect((await getBusinessSettingsServer()).business_phone).toBe('8037921351')
    })

    it('a row whose key looks like a secret never enters the settings, nor the cache', async () => {
        mockSelect.mockResolvedValueOnce({
            data: [
                { chave: 'tracking_meta_access_token', valor: 'EAAB-token' },
                { chave: 'x_api_key', valor: 'sk-123' },
                { chave: 'empresa_telefone', valor: '8037921351' },
            ],
            error: null,
        })
        const cachedSettings = mockCached[0]
        cachedSettings.mockClear()

        const settings = await getBusinessSettingsServer()
        expect(settings.tracking_meta_access_token).toBe('')
        expect(settings).not.toHaveProperty('x_api_key')
        expect(settings.business_phone).toBe('8037921351')
        expect(JSON.stringify(await cachedSettings.mock.results[0].value)).not.toMatch(/EAAB-token|sk-123/)
    })

    it('a failed read throws inside the cache (nothing is stored) and falls back to the defaults outside it', async () => {
        mockSelect.mockResolvedValueOnce({ data: null, error: { code: 'PGRST301', message: 'secret detail' } })
        const cachedSettings = mockCached[0]
        cachedSettings.mockClear()

        await expect(getBusinessSettingsServer()).resolves.toBe(DEFAULT_SETTINGS)
        await expect(cachedSettings.mock.results[0].value).rejects.toMatchObject({ code: 'PGRST301' })
        expect(logger.error).toHaveBeenCalledWith(expect.any(String), { code: 'PGRST301' })
    })
})
