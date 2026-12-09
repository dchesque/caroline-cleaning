'use client'

import { useEffect, useState } from 'react'
import { ChatWindow } from './chat-window'
import { useCarolChat } from '@/hooks/use-carol-chat'

// Loaded by ChatWidget on the first open (full mode), so the engine is not in every public page.
export default function CarolChatPanel({ isOpen, ...props }: Omit<React.ComponentProps<typeof ChatWindow>, 'chat'>) {
    const chat = useCarolChat()
    // Runs after the hook's restore effect, in the same batch: the window never shows an empty first frame
    const [ready, setReady] = useState(false)
    useEffect(() => setReady(true), [])
    return <ChatWindow {...props} isOpen={isOpen && ready} chat={chat} />
}
