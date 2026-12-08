'use client'

import { useEffect } from 'react'

/** Chat switched off in the admin: the "open chat" buttons lead to the callback form of the home page, on any device. */
export function ChatOffFallback() {
    useEffect(() => {
        const onOpenChat = () => {
            const form = document.getElementById('contact')
            if (form) form.scrollIntoView({ behavior: 'smooth' })
            else window.location.assign('/#contact')
        }
        window.addEventListener('open-chat', onOpenChat)
        return () => window.removeEventListener('open-chat', onOpenChat)
    }, [])
    return null
}
