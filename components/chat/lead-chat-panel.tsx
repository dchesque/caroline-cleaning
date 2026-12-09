'use client'

import { useEffect, useState } from 'react'
import { ChatWindow } from './chat-window'
import { useLeadChat } from '@/hooks/use-lead-chat'

// Loaded by ChatWidget on the first open (lead mode), so the engine is not in every public page.
export default function LeadChatPanel({ isOpen, ...props }: Omit<React.ComponentProps<typeof ChatWindow>, 'chat'>) {
    const chat = useLeadChat()
    // Runs after the hook's restore effect, in the same batch: the window never shows an empty first frame
    const [ready, setReady] = useState(false)
    useEffect(() => setReady(true), [])
    return <ChatWindow {...props} isOpen={isOpen && ready} chat={chat} />
}
