'use client'

import { Phone, MessageCircle } from 'lucide-react'
import { useTracking } from '@/components/tracking/tracking-provider'
import type { resolvePublicPhone } from '@/lib/business-config'
import { WhatsAppIcon } from '@/components/ui/whatsapp-icon'

interface FooterContactLinksProps {
    phone: ReturnType<typeof resolvePublicPhone>
}

/**
 * Client-side slice of the footer so `sms:`/`tel:`/`wa.me` clicks can fire
 * the right tracking events. Kept minimal so the rest of the footer stays
 * a server component.
 */
export function FooterContactLinks({ phone }: FooterContactLinksProps) {
    const { trackEvent } = useTracking()
    const { display: phoneDisplay, tel: telHref, sms: smsHref, wa: waHref } = phone
    // No usable phone: no empty "Text:" / "WhatsApp:" lines
    if (!phoneDisplay) return null

    return (
        <>
            <li className="flex gap-3">
                <Phone className="w-5 h-5 text-brandy-rose-500 shrink-0" />
                {telHref ? (
                    <a
                        href={telHref}
                        className="hover:text-white transition-colors"
                        onClick={() => trackEvent('ClickToCall', { content_name: 'Footer Call' })}
                    >
                        {phoneDisplay}
                    </a>
                ) : (
                    <span>{phoneDisplay}</span>
                )}
            </li>
            <li className="flex gap-3">
                <MessageCircle className="w-5 h-5 text-brandy-rose-500 shrink-0" />
                {smsHref ? (
                    <a
                        href={smsHref}
                        className="hover:text-white transition-colors"
                        onClick={() => trackEvent('ClickToCall', { content_name: 'Footer SMS' })}
                    >
                        Text: {phoneDisplay}
                    </a>
                ) : (
                    <span>Text: {phoneDisplay}</span>
                )}
            </li>
            {waHref && (
                <li className="flex gap-3">
                    <WhatsAppIcon className="w-5 h-5 shrink-0" style={{ color: '#25D366' }} />
                    <a
                        href={waHref}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="hover:text-white transition-colors"
                        onClick={() => trackEvent('ClickToWhatsApp', { content_name: 'Footer WhatsApp' })}
                    >
                        WhatsApp: {phoneDisplay}
                    </a>
                </li>
            )}
        </>
    )
}
