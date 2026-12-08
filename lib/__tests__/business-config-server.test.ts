const mockSelect = jest.fn()
const mockCached: jest.Mock[] = []
jest.mock('next/cache', () => ({
    unstable_cache: (fn: (...args: unknown[]) => unknown) => {
        const cached = jest.fn(fn)
        mockCached.push(cached)
        return cached
    },
}))
jest.mock('@/lib/supabase/static', () => ({ createStaticClient: () => ({ from: () => ({ select: mockSelect }) }) }))
jest.mock('@/lib/supabase/client', () => ({ createClient: jest.fn() }))
jest.mock('@/lib/logger', () => ({ logger: { error: jest.fn() } }))

import { getBusinessSettingsServer } from '@/lib/business-config-server'
import { DEFAULT_SETTINGS } from '@/lib/business-config'
import { logger } from '@/lib/logger'

describe('getBusinessSettingsServer', () => {
    it('returns the stored settings', async () => {
        mockSelect.mockResolvedValueOnce({ data: [{ chave: 'empresa_telefone', valor: '8037921351' }], error: null })
        expect((await getBusinessSettingsServer()).business_phone).toBe('8037921351')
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
