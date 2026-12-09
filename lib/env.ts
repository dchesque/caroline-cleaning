// lib/env.ts
// Validação de variáveis de ambiente em runtime

import { logger } from '@/lib/logger'

// 'A|B': either name is enough (new Supabase key name first, legacy name after).
const requiredEnvVars = [
    'NEXT_PUBLIC_SUPABASE_URL',
    'NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY|NEXT_PUBLIC_SUPABASE_ANON_KEY',
    'OPENROUTER_API_KEY',
] as const

const productionEnvVars = [
    'SUPABASE_SECRET_KEY|SUPABASE_SERVICE_ROLE_KEY',
    'TWILIO_ACCOUNT_SID',
    'TWILIO_AUTH_TOKEN',
    'TWILIO_PHONE_NUMBER',
    'CRON_SECRET',
    'NEXT_PUBLIC_APP_URL',
] as const

const isSet = (envVar: string) => envVar.split('|').some((name) => process.env[name])

export function validateEnv() {
    const missing: string[] = []

    for (const envVar of requiredEnvVars) {
        if (!isSet(envVar)) {
            missing.push(envVar.replace('|', ' or '))
        }
    }

    if (missing.length > 0) {
        throw new Error(
            `Missing required environment variables:\n${missing.join('\n')}`
        )
    }

    if (process.env.NODE_ENV === 'production') {
        const missingProd: string[] = []
        for (const envVar of productionEnvVars) {
            if (!isSet(envVar)) {
                missingProd.push(envVar.replace('|', ' or '))
            }
        }
        if (missingProd.length > 0) {
            console.error(
                `CRITICAL: Missing production environment variables:\n${missingProd.join('\n')}`
            )
        }
    }
}

export type ChatMode = 'lead' | 'full'

/** CHAT_MODE (legacy fallback NEXT_PUBLIC_CHAT_MODE): case and spaces do not matter; unknown values fall back to full with a warning. */
export function resolveChatMode(raw: string | undefined = process.env.CHAT_MODE || process.env.NEXT_PUBLIC_CHAT_MODE): ChatMode {
    const value = (raw ?? '').trim().toLowerCase()
    if (value === 'lead' || value === 'full') return value
    if (value) logger.warn('Unknown CHAT_MODE, using full', { value })
    return 'full'
}

export const env = {
    openRouterKey: process.env.OPENROUTER_API_KEY!,
    defaultModel: process.env.CAROL_DEFAULT_MODEL || 'anthropic/claude-3.5-sonnet',
    appUrl: process.env.NEXT_PUBLIC_APP_URL || 'http://localhost:3000',
}
