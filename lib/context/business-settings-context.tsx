'use client'

import React, { createContext, useContext } from 'react'
import type { BusinessSettings } from '@/lib/business-config'

const BusinessSettingsContext = createContext<BusinessSettings | undefined>(undefined)

export function BusinessSettingsProvider({
    children,
    initialSettings
}: {
    children: React.ReactNode
    initialSettings: BusinessSettings
}) {
    return (
        <BusinessSettingsContext.Provider value={initialSettings}>
            {children}
        </BusinessSettingsContext.Provider>
    )
}

export function useBusinessSettings() {
    const context = useContext(BusinessSettingsContext)
    if (context === undefined) {
        throw new Error('useBusinessSettings must be used within a BusinessSettingsProvider')
    }
    return context
}
