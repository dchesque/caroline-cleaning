import { unstable_cache } from 'next/cache'
import { createStaticClient } from '@/lib/supabase/static'
import { logger } from '@/lib/logger'
import type { BeforeAfterItem } from '@/types/before-after'
import type { PricingItem } from '@/components/landing/pricing'
import {
    BusinessSettings,
    DEFAULT_SETTINGS,
    mapDbToSettings
} from './business-config'

export interface PublicServiceArea { nome: string; cidade: string; estado: string | null }

// The home is rendered per request (see app/(public)/page.tsx) and reads everything below from this cache.
// revalidateLandingPage() drops every entry below; admin screens call it after each save.
const PUBLIC_CACHE = { revalidate: 300, tags: ['public-config'] }

// Second barrier after the anon RLS whitelist (same rule as migration 32): these settings go to the browser
const SECRET_KEY = /access_token|secret|api_key|private/i

// Inside the cache a failed read throws, so "empty" is never stored for 5 minutes.
const cachedSettings = unstable_cache(async (): Promise<BusinessSettings> => {
    const { data, error } = await createStaticClient().from('configuracoes').select('chave, valor')
    if (error) throw error
    return mapDbToSettings((data ?? []).filter((row) => !SECRET_KEY.test(row.chave)))
}, ['public-settings'], PUBLIC_CACHE)

const cachedBeforeAfter = unstable_cache(async (): Promise<BeforeAfterItem[]> => {
    const { data, error } = await createStaticClient()
        .from('before_after')
        .select('*')
        .eq('ativo', true)
        .order('ordem', { ascending: true })
    if (error) throw error
    return data ?? []
}, ['public-before-after'], PUBLIC_CACHE)

const cachedPricing = unstable_cache(async (): Promise<PricingItem[]> => {
    const { data, error } = await createStaticClient()
        .from('pricing_config')
        .select('*')
        .eq('is_active', true)
        .order('display_order', { ascending: true })
    if (error) throw error
    return data ?? []
}, ['public-pricing'], PUBLIC_CACHE)

const cachedServiceAreas = unstable_cache(async (): Promise<PublicServiceArea[]> => {
    const { data, error } = await createStaticClient()
        .from('areas_atendidas')
        .select('nome, cidade, estado')
        .eq('ativo', true)
        .order('nome')
    if (error) throw error
    return data ?? []
}, ['public-service-areas'], PUBLIC_CACHE)

/** Outside the cache: a failed read serves the fallback for this request only. */
async function orFallback<T>(read: () => Promise<T>, fallback: T, what: string): Promise<T> {
    try {
        return await read()
    } catch (error) {
        logger.error(`[public-config] ${what} read failed`, { code: (error as { code?: string } | null)?.code ?? 'unknown' })
        return fallback
    }
}

export const getBusinessSettingsServer = () => orFallback(cachedSettings, DEFAULT_SETTINGS, 'settings')
export const getPublicBeforeAfter = () => orFallback(cachedBeforeAfter, [], 'before_after')
export const getPublicPricing = () => orFallback(cachedPricing, [], 'pricing')
export const getPublicServiceAreas = () => orFallback(cachedServiceAreas, [], 'service areas')
