'use client'

import { useEffect } from 'react'
import { contactHref } from '@/lib/formatters'

/** Chat switched off in the admin: the "open chat" buttons lead to SMS, or to the footer contact block without a valid phone. */
export function ChatOffFallback({ phone }: { phone: string }) {
    useEffect(() => {
        const onOpenChat = () => {
            const href = contactHref('sms', phone)
            if (href) window.location.href = href
            else document.getElementById('footer-contact')?.scrollIntoView({ behavior: 'smooth' })
        }
        window.addEventListener('open-chat', onOpenChat)
        return () => window.removeEventListener('open-chat', onOpenChat)
    }, [phone])
    return null
}
