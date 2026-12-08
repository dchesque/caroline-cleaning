import type { Metadata } from 'next'

import { ChatOffFallback } from '@/components/chat/chat-off-fallback'
import { ChatWidget } from '@/components/chat/chat-widget'
import { AnnouncementBar } from '@/components/landing/announcement-bar'
import { ChatAvailabilityProvider } from '@/components/landing/chat-availability'
import { Header } from '@/components/landing/header'
import { TrackingProvider } from '@/components/tracking/tracking-provider'

import { DEFAULT_SETTINGS } from '@/lib/business-config'
import { resolveChatMode } from '@/lib/env'
import { formatPhoneUS } from '@/lib/formatters'
import { getBusinessSettingsServer } from '@/lib/business-config-server'
import { BusinessSettingsProvider } from '@/lib/context/business-settings-context'
import { getSiteUrl } from '@/lib/site-url'
import type { TrackingConfig } from '@/lib/tracking/types'

// shortcut: every public page is dynamic because CHAT_MODE is a runtime env; switch to ISR if traffic grows.
// Without this /privacy and /terms are prerendered at build, with no CHAT_MODE, so they would open the full chat.
export const dynamic = 'force-dynamic'

export async function generateMetadata(): Promise<Metadata> {
    const s = await getBusinessSettingsServer()
    const base = getSiteUrl()
    const title = s.seo_title || undefined
    const description = s.seo_description || undefined
    const image = s.seo_og_image || s.business_logo || undefined
    return {
        metadataBase: new URL(base),
        title,
        description,
        alternates: { canonical: './' },
        openGraph: { title, description, url: './', images: image ? [image] : undefined },
        twitter: { card: 'summary_large_image', title, description, images: image ? [image] : undefined },
    }
}

export default async function PublicLayout({
    children,
}: {
    children: React.ReactNode
}) {
    const stored = await getBusinessSettingsServer()
    // Blanked fields fall back here, once, for the whole site: the assistant name, and the shown
    // phone (derived from the one the links use, so the text and the link never disagree).
    const settings = {
        ...stored,
        ai_name: stored.ai_name || DEFAULT_SETTINGS.ai_name,
        business_phone_display: stored.business_phone_display || formatPhoneUS(stored.business_phone),
    }

    // Resolve chat mode server-side from env (no NEXT_PUBLIC_ prefix so it's
    // not baked into the client bundle — changing the env var + restarting the
    // server is enough to flip between flows, no rebuild required).
    // Falls back to the legacy NEXT_PUBLIC_CHAT_MODE for backwards compatibility.
    const chatMode = resolveChatMode()

    // Derive tracking config server-side so pixel scripts mount on first
    // render (avoids client fetch roundtrip delay for Pixel Helper detection).
    // NOTE: access_token is never shipped to the browser — it lives only in
    // the server-side CAPI route via service-role client.
    // JSONB values may come back as numbers (pixel IDs fit in float); coerce
    // to string so the injected snippets are valid JS (fbq('init', 'ID')).
    const asStr = (v: unknown): string => (v == null ? '' : String(v))

    const initialTrackingConfig: TrackingConfig = {
        meta_enabled: !!settings.tracking_meta_enabled,
        meta_pixel_id: asStr(settings.tracking_meta_pixel_id),
        meta_access_token: '',
        meta_capi_enabled: !!settings.tracking_meta_capi_enabled,
        meta_test_event_code: '', // server-side only (CAPI); no client code reads it
        google_ads_enabled: !!settings.tracking_google_ads_enabled,
        google_ads_id: asStr(settings.tracking_google_ads_id),
        google_ads_label: asStr(settings.tracking_google_ads_label),
        ga4_enabled: !!settings.tracking_ga4_enabled,
        ga4_measurement_id: asStr(settings.tracking_ga4_measurement_id),
        gtm_enabled: !!settings.tracking_gtm_enabled,
        gtm_id: asStr(settings.tracking_gtm_id),
        tiktok_enabled: !!settings.tracking_tiktok_enabled,
        tiktok_pixel_id: asStr(settings.tracking_tiktok_pixel_id),
        utmify_enabled: !!settings.tracking_utmify_enabled,
        utmify_pixel_id: asStr(settings.tracking_utmify_pixel_id),
        custom_head_scripts: asStr(settings.tracking_custom_head_scripts),
        custom_body_scripts: asStr(settings.tracking_custom_body_scripts),
    }

    const chatOn = settings.chat_enabled !== false

    return (
        <TrackingProvider initialConfig={initialTrackingConfig}>
            <BusinessSettingsProvider initialSettings={settings}>
                <ChatAvailabilityProvider value={chatOn ? chatMode : 'off'}>
                    <div className="min-h-screen bg-desert-storm">
                        <AnnouncementBar />
                        <Header />
                        {children}
                        {chatOn ? <ChatWidget mode={chatMode} /> : <ChatOffFallback />}
                    </div>
                </ChatAvailabilityProvider>
            </BusinessSettingsProvider>
        </TrackingProvider>
    )
}

