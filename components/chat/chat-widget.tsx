'use client'

import { usePathname } from 'next/navigation'
import dynamic from 'next/dynamic'
import { useState, useEffect, useCallback } from 'react'
import { Button } from '@/components/ui/button'
import { MessageCircle } from 'lucide-react'
import { ChatBubbleNotification } from './chat-bubble-notification'
import { cn } from '@/lib/utils'
import { useTracking } from '@/components/tracking/tracking-provider'
import { useBusinessSettings } from '@/lib/context/business-settings-context'

export type ChatMode = 'full' | 'lead'

// Each engine (window + hook) is its own chunk, fetched on the first open: a page load carries only the button and bubble.
const LeadChat = dynamic(() => import('./lead-chat-panel'), { ssr: false })
const CarolChat = dynamic(() => import('./carol-chat-panel'), { ssr: false })

export function ChatWidget({ mode = 'full' }: { mode?: ChatMode } = {}) {
    const pathname = usePathname()
    // Signing page: no widget, no bubble timers, no sound.
    const hidden = /^\/contrato\/[^/]+\/assinar(\/|$)/.test(pathname ?? '')
    const [isOpen, setIsOpen] = useState(false)
    // Stays true after the first open, so closing keeps the conversation mounted (as before)
    const [everOpened, setEverOpened] = useState(false)
    const { trackEvent } = useTracking()
    const { ai_name: assistantName } = useBusinessSettings()

    // Track if user has interacted with the page (enables audio autoplay)
    const [hasUserInteracted, setHasUserInteracted] = useState(false)

    const [showBubble, setShowBubble] = useState(false)
    const [bubbleContent, setBubbleContent] = useState({
        title: assistantName ? `Hi! I'm ${assistantName}.` : 'Hi!',
        message: "Need help scheduling a cleaning? 😊"
    })

    const INITIAL_DELAY_MS = 15000 // 15 seconds
    const SECOND_DELAY_MS = 45000 // 45 seconds total
    const BUBBLE_DISMISSED_KEY = 'carol-bubble-dismissed'
    const CHAT_TRACKED_KEY = 'chat-initiate-tracked'

    useEffect(() => {
        const wasDismissed = sessionStorage.getItem(BUBBLE_DISMISSED_KEY)
        if (hidden || wasDismissed || isOpen) return

        // First Trigger: 15 seconds
        const firstTimer = setTimeout(() => {
            if (!isOpen) {
                setShowBubble(true)
            }
        }, INITIAL_DELAY_MS)

        // Second Trigger: 45 seconds
        const secondTimer = setTimeout(() => {
            if (!isOpen) {
                setBubbleContent({
                    title: "Still here! 👋",
                    message: "I'm still here if you have any questions. Feel free to ask!"
                })
                // Re-show bubble if it was closed but not "dismissed"
                if (!sessionStorage.getItem(BUBBLE_DISMISSED_KEY)) {
                    setShowBubble(true)
                }
            }
        }, SECOND_DELAY_MS)

        return () => {
            clearTimeout(firstTimer)
            clearTimeout(secondTimer)
        }
    }, [isOpen, hidden])

    // Track user interaction to enable audio playback
    useEffect(() => {
        const enableAudio = () => setHasUserInteracted(true)

        const events = ['click', 'keydown', 'scroll', 'touchstart']
        events.forEach(event => window.addEventListener(event, enableAudio, { once: true }))

        return () => {
            events.forEach(event => window.removeEventListener(event, enableAudio))
        }
    }, [])

    // Play notification sound when bubble appears (only after user interaction)
    useEffect(() => {
        if (!hidden && showBubble && !isOpen && hasUserInteracted) {
            const audio = new Audio('/sounds/notification.mp3')
            audio.volume = 0.5
            audio.play().catch(e => {
                console.warn('Notification sound could not be played:', e)
            })
        }
    }, [hidden, showBubble, isOpen, hasUserInteracted])

    // Hide bubble when chat opens
    useEffect(() => {
        if (isOpen) {
            setShowBubble(false)
        }
    }, [isOpen])

    // Handler to close bubble
    const handleCloseBubble = () => {
        setShowBubble(false)
        // Mark as dismissed for this session
        sessionStorage.setItem(BUBBLE_DISMISSED_KEY, 'true')
    }

    const handleToggleChat = useCallback((newState?: boolean) => {
        const nextState = newState !== undefined ? newState : !isOpen

        // Once per session: reopening the chat must not count as another Meta "Contact".
        if (nextState && !isOpen && !sessionStorage.getItem(CHAT_TRACKED_KEY)) {
            sessionStorage.setItem(CHAT_TRACKED_KEY, 'true')
            trackEvent('InitiateChat', {
                content_name: 'Chat Widget',
            })
        }

        setIsOpen(nextState)
        if (nextState) {
            setEverOpened(true)
            setShowBubble(false)
        }
    }, [isOpen, trackEvent])

    // Handler to click bubble (opens chat)
    const handleBubbleClick = () => {
        handleToggleChat(true)
    }

    useEffect(() => {
        if (hidden) return // signing page: an "open chat" click opens nothing, so it sends no InitiateChat either
        const onOpenChat = () => {
            handleToggleChat(true)
        }
        const onCloseChat = () => {
            handleToggleChat(false)
        }
        window.addEventListener('open-chat', onOpenChat)
        window.addEventListener('close-chat', onCloseChat)
        return () => {
            window.removeEventListener('open-chat', onOpenChat)
            window.removeEventListener('close-chat', onCloseChat)
        }
    }, [handleToggleChat, hidden])

    const windowProps = {
        isOpen,
        onClose: () => handleToggleChat(false),
        className: "w-[90vw] h-[80vh] md:w-[400px] md:h-[600px] mb-4 rounded-xl shadow-2xl",
    }

    if (hidden) return null // after all hooks

    return (
        <div className="fixed bottom-4 right-4 z-50 flex flex-col items-end">
            {/* Chat Window: only the active mode's engine is loaded and mounted, from the first open on */}
            {everOpened && (mode === 'lead' ? <LeadChat {...windowProps} /> : <CarolChat {...windowProps} />)}

            {/* Button + Bubble Container */}
            <div className="relative">
                {/* Mini Bubble Notification */}
                <ChatBubbleNotification
                    isVisible={showBubble && !isOpen}
                    onClose={handleCloseBubble}
                    onClick={handleBubbleClick}
                    title={bubbleContent.title}
                    message={bubbleContent.message}
                />

                {/* Toggle Button */}
                <Button
                    size="icon"
                    onClick={() => handleToggleChat()}
                    aria-label="Open chat"
                    aria-hidden={isOpen}
                    tabIndex={isOpen ? -1 : 0}
                    className={cn(
                        "h-14 w-14 rounded-full shadow-lg bg-brandy-rose-500 hover:bg-brandy-rose-600 text-white transition-transform duration-300",
                        isOpen ? "rotate-90 scale-0 opacity-0" : "rotate-0 scale-100 opacity-100"
                    )}
                >
                    <MessageCircle className="h-6 w-6" />

                    {/* Notification dot when bubble is visible */}
                    {showBubble && !isOpen && (
                        <span className="absolute -top-1 -right-1 w-4 h-4 bg-green-500 rounded-full border-2 border-white animate-pulse" />
                    )}
                </Button>
            </div>
        </div>
    )
}
