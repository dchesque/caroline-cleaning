// hooks/use-lead-chat.ts
'use client'

import { useState, useCallback, useEffect, useRef } from 'react'
import { nanoid } from 'nanoid'
import type { ChatMessage } from '@/types/carol'
import type { LeadContext } from '@/types/lead-chat'
import { defaultLeadContext } from '@/types/lead-chat'
import { useTracking } from '@/components/tracking/tracking-provider'
import type { TrackingEventName, CustomData, UserData } from '@/lib/tracking/types'
import { getClientBrowserContext } from '@/lib/tracking/browser-context'
import { firstChatMessage } from '@/lib/formatters'
import { useBusinessSettings } from '@/lib/context/business-settings-context'
import { SEND_FAILED, refusalTextForTest, typingDelayLeft } from './use-carol-chat'

// Marker used to exclude synthetic (client-generated) messages from
// the history we send to the LLM — they were never part of a real LLM exchange.
const SYNTHETIC_ID_PREFIX = 'synthetic_'

const LEAD_CONTEXT_KEY = (id: string) => `lead_context_v3_${id}`
const LEAD_HISTORY_KEY = (id: string) => `lead_history_v3_${id}`
const LEAD_SESSION_KEY = 'chat_session_lead'
const MAX_HISTORY = 40 // server cap (LeadChatRequestSchema)

// Reads the stored session. Storage is untrusted: anything malformed, empty or
// already finished (shouldCloseChat) returns null so the caller starts fresh.
export function readStoredLeadSessionForTest(
  storage: Pick<Storage, 'getItem'>,
): { sessionId: string; messages: ChatMessage[]; context: LeadContext } | null {
  try {
    const sessionId = storage.getItem(LEAD_SESSION_KEY)
    if (!sessionId) return null
    const messages = JSON.parse(storage.getItem(LEAD_HISTORY_KEY(sessionId)) ?? 'null')
    const context = JSON.parse(storage.getItem(LEAD_CONTEXT_KEY(sessionId)) ?? 'null')
    if (!Array.isArray(messages) || messages.length === 0) return null
    const wellFormed = messages.every(
      (m) =>
        m && typeof m.id === 'string' && typeof m.content === 'string' &&
        (m.role === 'user' || m.role === 'assistant'),
    )
    if (!wellFormed) return null
    if (!context || typeof context !== 'object' || Array.isArray(context)) return null
    if (context.shouldCloseChat) return null
    return { sessionId, messages, context }
  } catch {
    return null
  }
}

// Messages -> API history: drops system, synthetic and failed messages, caps each
// item at the server limit (2000 chars) and the list at the last 40.
export function buildLeadHistoryForTest(messages: ChatMessage[]) {
  return messages
    .filter((m) => m.role !== 'system' && m.status !== 'error' && !m.id.startsWith(SYNTHETIC_ID_PREFIX))
    .map((m) => ({ role: m.role as 'user' | 'assistant', content: m.content.slice(0, 2000) }))
    .slice(-MAX_HISTORY)
}

function safeSession(): Storage | null {
  try {
    return typeof window === 'undefined' ? null : window.sessionStorage
  } catch {
    return null
  }
}

export function useLeadChat() {
  const [messages, setMessages] = useState<ChatMessage[]>([])
  const [isLoading, setIsLoading] = useState(false)
  const [isProcessing, setIsProcessing] = useState(false) // Separate flag to prevent race conditions
  const [sessionId, setSessionId] = useState<string>('')
  const [context, setContext] = useState<LeadContext>(defaultLeadContext())
  const [error, setError] = useState<string | null>(null)
  const { trackEvent } = useTracking()
  const { ai_greeting } = useBusinessSettings()
  const mountedRef = useRef(false)
  const closeTimerRef = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)

  useEffect(() => {
    mountedRef.current = true
    return () => {
      mountedRef.current = false
      clearTimeout(closeTimerRef.current)
    }
  }, [])

  // Restore the stored session, or start fresh with a hardcoded greeting (no LLM call).
  // Runs in an effect so the first client render matches the server render.
  useEffect(() => {
    const storage = safeSession()
    const restored = storage && readStoredLeadSessionForTest(storage)
    if (restored) {
      setSessionId(restored.sessionId)
      setMessages(restored.messages)
      setContext(restored.context)
      return
    }

    // Rejected or missing session: drop the old entries so visitor data does not linger.
    try {
      const oldId = storage?.getItem(LEAD_SESSION_KEY)
      if (oldId) {
        storage?.removeItem(LEAD_HISTORY_KEY(oldId))
        storage?.removeItem(LEAD_CONTEXT_KEY(oldId))
      }
    } catch {}

    const newId = nanoid(16)
    setSessionId(newId)
    try {
      storage?.setItem(LEAD_SESSION_KEY, newId)
    } catch {}

    const greeting: ChatMessage = {
      id: `${SYNTHETIC_ID_PREFIX}${nanoid()}`,
      role: 'assistant',
      content: firstChatMessage(ai_greeting, "Our service is fully personalized — a team member will reach out to schedule a free evaluation visit with a no-commitment quote. To get started, what's your name?"),
      timestamp: new Date().toISOString(),
      status: 'sent',
    }
    setMessages([greeting])
  }, [])

  // Persist messages to sessionStorage
  useEffect(() => {
    if (sessionId && messages.length > 0) {
      try {
        safeSession()?.setItem(LEAD_HISTORY_KEY(sessionId), JSON.stringify(messages))
      } catch {}
    }
  }, [messages, sessionId])

  // Persist context to sessionStorage
  useEffect(() => {
    if (sessionId) {
      try {
        safeSession()?.setItem(LEAD_CONTEXT_KEY(sessionId), JSON.stringify(context))
      } catch {}
    }
  }, [context, sessionId])

  const sendMessage = useCallback(
    async (content: string) => {
      const trimmed = content.trim()
      // Prevent processing if already processing (not just loading)
      if (!trimmed || isProcessing || isLoading) return

      // Prevent duplicate messages (user double-tapping send button or rapid retries)
      const lastMessage = messages[messages.length - 1]
      if (lastMessage?.role === 'user' && lastMessage.status !== 'error' && lastMessage.content === trimmed) {
        console.warn('[use-lead-chat] Duplicate message ignored')
        return
      }

      setIsProcessing(true) // Set immediately to prevent race conditions
      setIsLoading(true)
      setError(null)

      const userMessage: ChatMessage = {
        id: nanoid(),
        role: 'user',
        content: trimmed,
        timestamp: new Date().toISOString(),
        status: 'sending',
      }
      setMessages((prev) => [...prev, userMessage])

      // Build history for API: exclude system messages and synthetic client-generated
      // messages (e.g. the hardcoded greeting) that were never part of an LLM exchange.
      const historyForApi = buildLeadHistoryForTest(messages)

      // What the visitor reads if this fails: never the text of a network or parser error (same as the Carol chat)
      let failure = SEND_FAILED
      const sentAt = Date.now()
      try {
        const response = await fetch('/api/lead-chat', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            message: trimmed,
            sessionId,
            history: historyForApi,
            context,
            browserContext: getClientBrowserContext(),
          }),
        })

        if (!response.ok) {
          failure = await refusalTextForTest(response)
          throw new Error(`lead chat request refused: ${response.status}`)
        }

        const data = await response.json()

        // Update context from server response
        if (data.context) {
          setContext(data.context as LeadContext)
        }

        // Forward server-triggered conversion to the pixel layer (dedup via event_id).
        if (data.conversion?.eventId && data.conversion.eventName) {
          trackEvent(
            data.conversion.eventName as TrackingEventName,
            data.conversion.customData as Partial<CustomData> | undefined,
            data.conversion.userData as Partial<UserData> | undefined,
            { eventId: data.conversion.eventId },
          )
        }

        // Mark user message as sent
        setMessages((prev) =>
          prev.map((m) => (m.id === userMessage.id ? { ...m, status: 'sent' as const } : m))
        )

        // Typing delay for human feel: the dots show at least 1.5 s from the send, not 1.5 s after the answer
        await new Promise((resolve) => setTimeout(resolve, typingDelayLeft(sentAt, 1500)))

        const assistantMessage: ChatMessage = {
          id: nanoid(),
          role: 'assistant',
          content: data.message,
          timestamp: data.timestamp || new Date().toISOString(),
          status: 'sent',
        }
        setMessages((prev) => [...prev, assistantMessage])

        // Auto-close after the farewell is on screen (3 s to read it)
        if (data.context?.shouldCloseChat && mountedRef.current) {
          clearTimeout(closeTimerRef.current)
          closeTimerRef.current = setTimeout(() => {
            window.dispatchEvent(new CustomEvent('close-chat'))
          }, 3000)
        }
      } catch {
        setMessages((prev) =>
          prev.map((m) =>
            m.id === userMessage.id ? { ...m, status: 'error' as const } : m
          )
        )
        setError(failure)
      } finally {
        setIsLoading(false)
        setIsProcessing(false) // Reset processing flag to allow new messages
      }
    },
    [isLoading, isProcessing, sessionId, context, messages, trackEvent]
  )

  const clearMessages = useCallback(() => {
    const storage = safeSession()
    try {
      if (sessionId) {
        storage?.removeItem(LEAD_HISTORY_KEY(sessionId))
        storage?.removeItem(LEAD_CONTEXT_KEY(sessionId))
      }
    } catch {}
    const newId = nanoid(16)
    try {
      storage?.setItem(LEAD_SESSION_KEY, newId)
    } catch {}
    setSessionId(newId)
    setMessages([])
    setContext(defaultLeadContext())
    setError(null)
  }, [sessionId])

  return {
    messages,
    isLoading,
    sessionId,
    sendMessage,
    clearMessages,
    error,
  }
}
