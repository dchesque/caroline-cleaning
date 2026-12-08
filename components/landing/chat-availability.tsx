'use client'

import { createContext, useContext } from 'react'

/** What the site's chat does right now: off (contact form instead), lead (captures contact data) or full (books visits). */
export type ChatAvailability = 'off' | 'lead' | 'full'

const ChatAvailabilityContext = createContext<ChatAvailability>('full')

export const ChatAvailabilityProvider = ChatAvailabilityContext.Provider

/** Site text promises "schedule in the chat" only when this is 'full'. */
export function useChatAvailability() {
    return useContext(ChatAvailabilityContext)
}
