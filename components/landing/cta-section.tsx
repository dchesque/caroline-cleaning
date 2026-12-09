'use client'

import { Button } from '@/components/ui/button'
import { MessageCircle } from 'lucide-react'

import { useBusinessSettings } from '@/lib/context/business-settings-context'
import { resolvePublicPhone } from '@/lib/business-config'
import { useTracking } from '@/components/tracking/tracking-provider'

export function CTASection() {
    const settings = useBusinessSettings()
    const { sms: smsHref, display: phoneDisplay } = resolvePublicPhone(settings)
    const { trackEvent } = useTracking()

    const openChat = () => {
        window.dispatchEvent(new CustomEvent('open-chat'))
    }

    return (
        <section className="py-20 md:py-32 bg-brandy-rose-600 text-white overflow-hidden relative">
            <div className="absolute top-0 left-0 w-full h-full bg-gradient-to-br from-white/10 to-transparent"></div>

            <div className="container relative text-center">
                <h2 className="font-heading text-3xl md:text-4xl lg:text-5xl text-white mb-4">
                    {settings.cta_title || 'Ready for a Spotless Home or Office?'}
                </h2>
                <p className="text-lg text-brandy-rose-100 mb-8 max-w-2xl mx-auto">
                    {settings.cta_subtitle || 'Serving Fort Mill, SC, Charlotte, NC, and nearby cities. Chat with Carol for a fast quote and easy scheduling.'}
                </p>

                <div className="flex flex-col sm:flex-row gap-4 justify-center">
                    <Button
                        size="lg"
                        variant="secondary"
                        className="gap-2 text-base bg-white text-foreground hover:bg-brandy-rose-50 h-14 px-8"
                        onClick={openChat}
                        data-fbignore="true"
                    >
                        <MessageCircle className="w-5 h-5" />
                        {settings.cta_button_text || 'Request a Visit'}
                    </Button>
                </div>

                {phoneDisplay && (
                    <p className="text-sm text-brandy-rose-200 mt-4">
                        Prefer texting?{' '}
                        {smsHref ? (
                            <a
                                href={smsHref}
                                className="text-white hover:underline font-medium"
                                onClick={() => trackEvent('ClickToCall', { content_name: 'CTA SMS' })}
                            >
                                Text us at {phoneDisplay}
                            </a>
                        ) : (
                            <span className="font-medium text-white">Text us at {phoneDisplay}</span>
                        )}
                    </p>
                )}
            </div>
        </section>
    )
}
