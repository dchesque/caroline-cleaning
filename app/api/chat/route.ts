import { NextRequest, NextResponse } from 'next/server'
import { CarolAgent } from '@/lib/ai/carol-agent'
import { logger } from '@/lib/logger'
import { chatLogger } from '@/lib/services/chat-logger'
import { createAdminClient } from '@/lib/supabase/server'
import { nanoid } from 'nanoid'
import { checkRateLimit, getClientIp, RATE_LIMITS } from '@/lib/rate-limit'
import { ChatRequestSchema, parseJson } from '@/lib/validation/schemas'
import type { ChatResponse } from '@/lib/ai/carol-agent'
import type { BrowserContext } from '@/lib/tracking/browser-context'

export const dynamic = 'force-dynamic'

// Issue 16: Module-level singleton to avoid re-instantiating per request
let agentInstance: CarolAgent | null = null
function getAgent(): CarolAgent {
    if (!agentInstance) {
        agentInstance = new CarolAgent()
    }
    return agentInstance
}

// Issue 14: Per-session rate limit — second layer of defense using Supabase.
// Limits a single session to 100 messages to prevent abuse.
const SESSION_MESSAGE_LIMIT = 100

async function checkSessionMessageLimit(sessionId: string): Promise<boolean> {
    try {
        const supabase = createAdminClient()
        const { count, error } = await supabase
            .from('chat_logs')
            .select('id', { count: 'exact', head: true })
            .eq('session_id', sessionId)

        if (error) {
            // If the check fails, allow the request (fail-open)
            logger.warn('Session rate limit check failed', { error: error.message, sessionId })
            return true
        }

        return (count ?? 0) < SESSION_MESSAGE_LIMIT
    } catch {
        // Fail-open: don't block if check errors out
        return true
    }
}

export async function POST(req: NextRequest) {
    const ip = getClientIp(req);
    if (!checkRateLimit(ip, RATE_LIMITS.chat)) {
        return NextResponse.json(
            { error: 'Too many requests. Please try again later.' },
            { status: 429 }
        );
    }

    const parsed = await parseJson(req, ChatRequestSchema)
    if (!parsed.ok) {
        return NextResponse.json({ error: parsed.error }, { status: parsed.status })
    }
    const { message, sessionId, browserContext: clientBrowserContext } = parsed.data

    const browserContext: BrowserContext = {
        ...(clientBrowserContext ?? {}),
        clientIp: ip,
        userAgent: clientBrowserContext?.userAgent || req.headers.get('user-agent') || undefined,
        referrer: clientBrowserContext?.referrer || req.headers.get('referer') || undefined,
    }

    try {
        // Garantir session_id
        const currentSessionId = sessionId || nanoid(16)

        // Issue 14: Per-session rate limit check
        const withinLimit = await checkSessionMessageLimit(currentSessionId)
        if (!withinLimit) {
            logger.warn('Session message limit exceeded', { sessionId: currentSessionId, limit: SESSION_MESSAGE_LIMIT })
            return NextResponse.json(
                { error: 'Message limit reached for this conversation. Please start a new chat.' },
                { status: 429 }
            )
        }

        const startTime = Date.now()

        logger.info('Chat Request Received', {
            sessionId: currentSessionId,
            messageLength: message.length,
            timestamp: new Date().toISOString()
        })

        // Issue 16: Use singleton agent instead of creating per request
        const carol = getAgent()
        const CHAT_TIMEOUT = 60_000; // 60 seconds

        const response: ChatResponse = await Promise.race([
          carol.chat(message, currentSessionId, browserContext),
          new Promise<never>((_, reject) =>
            setTimeout(() => reject(new Error('Chat processing timeout')), CHAT_TIMEOUT)
          ),
        ]);

        const duration = Date.now() - startTime

        // Log the user interaction (fire-and-forget)
        const contextWithTracking = {
            ...(response.metrics?.contextSnapshot || {}),
            tracking: response.conversion ? {
                eventId: response.conversion.eventId,
                eventName: response.conversion.eventName,
            } : undefined,
        }
        chatLogger.logInteraction({
            sessionId: currentSessionId,
            clienteId: response.cliente_id,
            direction: 'user',
            messageContent: message,
            stateBefore: response.state_before,
            stateAfter: response.state,
            llmCalls: [], // the model calls belong to the assistant row
            toolCalls: [],
            handlersExecuted: response.metrics?.handlersExecuted || [],
            extractedData: response.metrics?.extractedData || {},
            contextSnapshot: contextWithTracking,
            errors: response.metrics?.errors || [],
            responseTimeMs: duration,
        }).catch(() => {}) // Silently ignore logging errors

        // Log the assistant response with full metrics (fire-and-forget)
        chatLogger.logInteraction({
            sessionId: currentSessionId,
            clienteId: response.cliente_id,
            direction: 'assistant',
            messageContent: response.message,
            stateBefore: response.state_before,
            stateAfter: response.state,
            llmCalls: response.metrics?.llmCalls || [],
            toolCalls: [], // CarolAgent uses state machine, not OpenAI tools
            handlersExecuted: response.metrics?.handlersExecuted || [],
            extractedData: response.metrics?.extractedData || {},
            contextSnapshot: contextWithTracking,
            errors: response.metrics?.errors || [],
            responseTimeMs: 0,
        }).catch(() => {}) // Silently ignore logging errors

        logger.info('Chat Request Completed', {
            sessionId: currentSessionId,
            durationMs: duration,
            state: response.state
        })

        // Only what the chat widget reads. The turn's metrics, the client id and the state before stay on the server
        // (they went to the chat log above).
        return NextResponse.json({
            message: response.message,
            session_id: response.session_id,
            state: response.state,
            timestamp: response.timestamp,
            conversion: response.conversion,
        }, { status: 200 })

    } catch (error) {
        // Issue 15: Log detailed error server-side, return generic message to client
        // The error class only: its message can quote a row (a name, a phone, an address)
        logger.error('Chat processing failed', {
            error: error instanceof Error ? error.constructor.name : 'unknown',
            timestamp: new Date().toISOString()
        })

        if (error instanceof Error && error.message === 'Chat processing timeout') {
            return NextResponse.json(
                { error: 'Request took too long. Please try again.' },
                { status: 504 }
            )
        }

        return NextResponse.json(
            { error: 'Something went wrong while processing your message. Please try again.' },
            { status: 500 }
        )
    }
}

export async function GET() {
    return NextResponse.json({
        status: 'ok',
        service: 'carol-ai-native',
        timestamp: new Date().toISOString()
    })
}
