// hooks/use-carol-chat.ts
'use client'

import { useState, useCallback, useEffect } from 'react'
import { nanoid } from 'nanoid'
import type { ChatMessage, ChatResponse } from '@/types/carol'
import { useTracking } from '@/components/tracking/tracking-provider'
import type { TrackingEventName, CustomData, UserData } from '@/lib/tracking/types'
import { getClientBrowserContext } from '@/lib/tracking/browser-context'
import { firstChatMessage } from '@/lib/formatters'
import { useBusinessSettings } from '@/lib/context/business-settings-context'

interface UseCarolChatReturn {
    messages: ChatMessage[]
    isLoading: boolean
    sessionId: string
    sendMessage: (content: string) => Promise<void>
    clearMessages: () => void
    error: string | null
}

const CAROL_SESSION_KEY = 'chat_session_carol'
export const SEND_FAILED = 'Something went wrong. Please try again.'

/** A refused request: the route's own sentence, or the fixed one when the body is not JSON (a proxy's 502 page). */
export async function refusalTextForTest(response: { json: () => Promise<unknown> }): Promise<string> {
    const body = await response.json().catch(() => null) as { error?: unknown } | null
    return typeof body?.error === 'string' && body.error ? body.error : SEND_FAILED
}

/** What is left of the minimum typing time once the answer is in: the dots show at least minMs from the send, never minMs on top of the server's time. */
export function typingDelayLeft(sentAt: number, minMs: number, now: number = Date.now()): number {
    return Math.max(0, minMs - (now - sentAt))
}

export function useCarolChat(): UseCarolChatReturn {
    const [messages, setMessages] = useState<ChatMessage[]>([])
    const [isLoading, setIsLoading] = useState(false)
    const [sessionId, setSessionId] = useState<string>('')
    const [error, setError] = useState<string | null>(null)
    const { trackEvent } = useTracking()
    const { ai_greeting } = useBusinessSettings()

    // Restaurar a sessão guardada (em effect: o 1º render do cliente = render do servidor)
    // ou iniciar uma nova com greeting automático.
    useEffect(() => {
        try {
            const id = window.sessionStorage.getItem(CAROL_SESSION_KEY)
            const saved = id ? JSON.parse(window.sessionStorage.getItem(`chat_history_${id}`) ?? 'null') : null
            if (id && Array.isArray(saved) && saved.length > 0 &&
                saved.every((m) => m && typeof m.id === 'string' && typeof m.content === 'string' &&
                    (m.role === 'user' || m.role === 'assistant'))) {
                setSessionId(id)
                setMessages(saved)
                return
            }
        } catch {}

        const newId = nanoid(16)
        setSessionId(newId)
        try {
            window.sessionStorage.setItem(CAROL_SESSION_KEY, newId)
        } catch {}

        // Auto-greeting: Carol se apresenta e pede o telefone imediatamente
        const greeting: ChatMessage = {
            id: nanoid(),
            role: 'assistant',
            content: firstChatMessage(ai_greeting, 'To get started, could you share your phone number with me?'),
            timestamp: new Date().toISOString(),
            status: 'sent'
        }
        setMessages([greeting])
    }, [])

    // Salvar no localStorage para persistência visual durante a sessão atual
    useEffect(() => {
        if (sessionId && messages.length > 0) {
            try {
                sessionStorage.setItem(`chat_history_${sessionId}`, JSON.stringify(messages))
            } catch {}
        }
    }, [messages, sessionId])

    const sendMessage = useCallback(async (content: string) => {
        if (!content.trim() || isLoading) return

        setIsLoading(true)
        setError(null)

        // Optimistic update: adicionar mensagem do usuário imediatamente
        const userMessage: ChatMessage = {
            id: nanoid(),
            role: 'user',
            content: content.trim(),
            timestamp: new Date().toISOString(),
            status: 'sending'
        }

        setMessages(prev => [...prev, userMessage])

        // What the customer reads if this fails: never the text of a network or parser error
        let failure = SEND_FAILED
        const sentAt = Date.now()
        try {
            // Chamar API
            const response = await fetch('/api/chat', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                    message: content.trim(),
                    sessionId: sessionId,
                    browserContext: getClientBrowserContext(),
                })
            })

            if (!response.ok) {
                failure = await refusalTextForTest(response)
                throw new Error(`chat request refused: ${response.status}`)
            }

            const data: ChatResponse = await response.json()

            // Forward server-triggered conversion to the pixel layer (dedup
            // happens on Meta via shared event_id — server already fired CAPI).
            if (data.conversion?.eventId && data.conversion.eventName) {
                trackEvent(
                    data.conversion.eventName as TrackingEventName,
                    data.conversion.customData as Partial<CustomData> | undefined,
                    data.conversion.userData as Partial<UserData> | undefined,
                    { eventId: data.conversion.eventId },
                )
            }

            // Atualizar mensagem do usuário como enviada
            setMessages(prev => prev.map(m =>
                m.id === userMessage.id
                    ? { ...m, status: 'sent' as const }
                    : m
            ))

            // Typing delay — mantém o TypingIndicator visível por ao menos 2s desde o envio
            // para dar sensação de conversa com humano
            await new Promise(resolve => setTimeout(resolve, typingDelayLeft(sentAt, 2000)))

            // Adicionar resposta da Carol
            const assistantMessage: ChatMessage = {
                id: nanoid(),
                role: 'assistant',
                content: data.message,
                timestamp: data.timestamp,
                status: 'sent'
            }

            setMessages(prev => [...prev, assistantMessage])

        } catch (err) {
            console.error('Error sending message:', err)

            // Marcar mensagem como erro
            setMessages(prev => prev.map(m =>
                m.id === userMessage.id
                    ? { ...m, status: 'error' as const }
                    : m
            ))

            setError(failure)
        } finally {
            setIsLoading(false)
        }
    }, [isLoading, sessionId, trackEvent])

    const clearMessages = useCallback(() => {
        try {
            if (sessionId) sessionStorage.removeItem(`chat_history_${sessionId}`)
        } catch {}
        setMessages([])
        setError(null)
        // Gerar novo session_id para conversa limpa
        const newId = nanoid(16)
        try {
            sessionStorage.setItem(CAROL_SESSION_KEY, newId)
        } catch {}
        setSessionId(newId)
    }, [sessionId])

    return {
        messages,
        isLoading,
        sessionId,
        sendMessage,
        clearMessages,
        error
    }
}
