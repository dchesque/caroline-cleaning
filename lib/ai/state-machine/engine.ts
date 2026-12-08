// lib/ai/state-machine/engine.ts
// Core state machine engine for Carol - processes messages through registered state handlers

import { CarolState, SessionContext, HandlerResult, StateHandler } from './types'
import { CarolServices } from '@/lib/services/carol-services'
import { CarolLLM, LLMCallRecord } from '../llm'
import { logger } from '@/lib/logger'
import type { BrowserContext } from '@/lib/tracking/browser-context'

export interface ProcessingMetrics {
  llmCalls: LLMCallRecord[]
  handlersExecuted: { handler: string; duration_ms: number }[]
  extractedData: Record<string, unknown>
  contextSnapshot: Record<string, unknown>
  errors: { type: 'warning' | 'error'; message: string; state?: string }[]
}

/** Maximum number of silent (auto) transitions before forcing a stop. */
export const MAX_AUTO_TRANSITIONS = 10

/** Reply sent when a handler fails or times out; never send an empty reply. */
export const TECHNICAL_ISSUE = 'Sorry, I had a technical hiccup. Could you send that again?'

// shortcut: in-memory queue, valid for one server process; move to a DB lock if the app ever runs on more than one instance
const sessionQueue = new Map<string, Promise<unknown>>()

/** Maximum time (ms) a single handler is allowed to run before being aborted. */
const HANDLER_TIMEOUT_MS = 30_000

function withTimeout<T>(promise: Promise<T>, ms: number, label: string): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined
  return Promise.race([
    promise,
    new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(new Error(`Handler timeout: ${label} exceeded ${ms}ms`)), ms)
    }),
  ]).finally(() => clearTimeout(timer))
}

/** What a log line may say about a thrown error: its code or name. The message can quote a row or what the customer typed. */
const errorCode = (err: unknown): string =>
  String((err as { code?: unknown } | null)?.code ?? (err instanceof Error ? err.name : 'unknown'))

/** All valid CarolState values for runtime validation. */
const VALID_STATES: ReadonlySet<string> = new Set<CarolState>([
  'GREETING', 'COLLECT_PHONE', 'CONFIRM_PHONE', 'LOOKUP_CUSTOMER', 'VERIFY_PHONE',
  'NEW_CUSTOMER_NAME', 'EXPLAIN_FIRST_VISIT', 'COLLECT_VISIT_PREFERENCES', 'NEW_CUSTOMER_ADDRESS',
  'CHECK_ZIP', 'ZIP_NOT_COVERED', 'CREATE_LEAD',
  'RETURNING_CUSTOMER', 'DETECT_INTENT',
  'CONFIRM_ADDRESS', 'ASK_SERVICE_TYPE', 'ASK_ADDONS', 'ASK_DATE', 'COLLECT_DATE',
  'CHECK_AVAILABILITY', 'NO_SLOTS', 'COLLECT_TIME', 'CREATE_BOOKING',
  'CONFIRM_SUMMARY', 'COLLECT_PREFERENCE', 'UPDATE_PREFERENCE',
  'SHOW_APPOINTMENTS', 'SELECT_APPOINTMENT', 'CONFIRM_CANCEL', 'CANCEL_APPOINTMENT',
  'CONFIRM_RESCHEDULE',
  'FAQ_RESPONSE', 'ASK_CALLBACK_TIME', 'SCHEDULE_CALLBACK',
  'UPDATE_CLIENT_INFO', 'SAVE_PET_INFO', 'SAVE_ALLERGY_INFO',
  'DEFLECT_PRICE', 'GUARDRAIL', 'DONE',
])

/** Validate that a state value is a valid CarolState. Falls back to GREETING with a warning. */
function validateState(state: string | undefined | null, sessionId: string): CarolState {
  if (state && VALID_STATES.has(state)) {
    return state as CarolState
  }
  logger.warn('Invalid state value detected, defaulting to GREETING', {
    sessionId,
    invalidState: state,
  })
  return 'GREETING'
}

/** The only states a session may run while an existing account waits for its texted code. */
const OPEN_WITHOUT_CODE: ReadonlySet<CarolState> = new Set<CarolState>([
  'GREETING', 'COLLECT_PHONE', 'CONFIRM_PHONE', 'LOOKUP_CUSTOMER', 'VERIFY_PHONE',
  'FAQ_RESPONSE', 'DEFLECT_PRICE', 'GUARDRAIL', 'ASK_CALLBACK_TIME', 'SCHEDULE_CALLBACK', 'DONE',
])

/**
 * Checked before EVERY handler runs: the state restored from the stored session and each silent hand-off.
 * An existing account found by phone (`pending_cliente_id`) and not opened with the code sends any other state to VERIFY_PHONE.
 */
function guardAccount(state: CarolState, context: SessionContext): CarolState {
  if (!context.pending_cliente_id || context.phone_verified === true || OPEN_WITHOUT_CODE.has(state)) return state
  // No code can open the account any more (three wrong ones, or none could be texted): the customer may still ask a
  // question or say no to the call back. DETECT_INTENT reads nothing of the account, and whatever it hands a
  // booking, cancel or account request to passes here again and lands on VERIFY_PHONE (the call-back offer).
  if (state === 'DETECT_INTENT' && !context.verify_code_hash) return state
  return 'VERIFY_PHONE'
}

/** A session not used for this long starts again from the greeting, whoever it had identified. */
const SESSION_IDLE_LIMIT_MS = 24 * 60 * 60_000

/**
 * Checked once, where the session is loaded: why the stored identity must not be used for this turn, or null.
 * - `idle`: the last saved turn is more than 24 hours old. A time that is missing or cannot be read is "old" for a
 *   session that identifies someone (`cliente_id`); one that identifies nobody is left alone.
 * - `unverified`: marked as an existing customer without `phone_verified` (a session from before the code existed).
 *   A session waiting for its code has `pending_cliente_id` and is not this case: the guard below handles it.
 */
function staleIdentity(context: SessionContext): 'idle' | 'unverified' | null {
  // `_last_activity` is written by updateSession with every saved turn and by nothing else
  // (the `last_activity` column is also moved by the n8n webhook, which is not the visitor)
  const age = Date.now() - Date.parse(context._last_activity ?? '')
  if (Number.isNaN(age) ? !!context.cliente_id : age > SESSION_IDLE_LIMIT_MS) return 'idle'
  if (context.is_returning === true && context.phone_verified !== true && !context.pending_cliente_id) return 'unverified'
  return null
}

type ProcessResult = Awaited<ReturnType<CarolStateMachine['processTurn']>>

export class CarolStateMachine {
  private handlers: Map<CarolState, StateHandler>
  private services: CarolServices
  private llm: CarolLLM

  constructor(services: CarolServices, llm: CarolLLM) {
    this.services = services
    this.llm = llm
    this.handlers = new Map()
  }

  // ─────────────────────────────────────────
  // Public API
  // ─────────────────────────────────────────

  /**
   * Register a handler for a given state.
   * Handlers are typically registered during application bootstrap.
   */
  registerHandler(state: CarolState, handler: StateHandler): void {
    this.handlers.set(state, handler)
  }

  /**
   * Process an incoming user message within a session.
   *
   * 1. Load (or initialise) session context.
   * 2. Run the handler for the current state.
   * 3. Apply context updates + state transitions.
   * 4. Chain silent transitions (up to MAX_AUTO_TRANSITIONS).
   * 5. Persist context and messages.
   * 6. Return the final response and state.
   */
  process(
    message: string,
    sessionId: string,
    browserContext?: BrowserContext,
  ): Promise<ProcessResult> {
    // Messages of one session run one after another; a failed turn does not block the next.
    const run = (sessionQueue.get(sessionId) ?? Promise.resolve())
      .catch(() => undefined)
      .then(() => this.processTurn(message, sessionId, browserContext))
    sessionQueue.set(sessionId, run)
    const cleanup = () => {
      if (sessionQueue.get(sessionId) === run) sessionQueue.delete(sessionId)
    }
    run.then(cleanup, cleanup)
    return run
  }

  private async processTurn(
    message: string,
    sessionId: string,
    browserContext?: BrowserContext,
  ): Promise<{
    response: string
    state: CarolState
    state_before: CarolState
    metrics: ProcessingMetrics
    cliente_id?: string
    conversion?: {
      eventId: string
      eventName: string
      userData?: Record<string, unknown>
      customData?: Record<string, unknown>
    }
  }> {
    // Initialize metrics
    const metrics: ProcessingMetrics = {
      llmCalls: [],
      handlersExecuted: [],
      extractedData: {},
      contextSnapshot: {},
      errors: [],
    }

    // 1. Load context
    let context = await this.services.getSession(sessionId)

    // If there is no state yet, initialise with defaults
    if (!context.state) {
      context = this.initializeContext()
    }

    // Same session id, nothing of the old conversation: it restarts at the greeting
    const stale = staleIdentity(context)
    if (stale) {
      logger.warn('Stored session dropped, conversation restarts', { sessionId, reason: stale })
      context = { ...this.initializeContext(), browser_context: context.browser_context }
    }
    const wasVerified = context.phone_verified === true

    // Merge incoming browser context (from request) on top of whatever was
    // persisted from previous turns. Client won't always resend (e.g. fbc only
    // available on the first visit), so the stored values act as fallback.
    if (browserContext) {
      const prev = (context.browser_context as BrowserContext | undefined) || {}
      context.browser_context = {
        fbc: browserContext.fbc || prev.fbc,
        fbp: browserContext.fbp || prev.fbp,
        clientIp: browserContext.clientIp || prev.clientIp,
        userAgent: browserContext.userAgent || prev.userAgent,
        eventSourceUrl: browserContext.eventSourceUrl || prev.eventSourceUrl,
        referrer: browserContext.referrer || prev.referrer,
      }
    }

    // Handlers get no session id argument: the code step needs it (the hash is salted with it)
    context.session_id = sessionId

    let currentState = guardAccount(validateState(context.state, sessionId), context)
    context.state = currentState
    const stateBefore: CarolState = currentState

    // Global loop protection: track consecutive same-state interactions
    const sameStateCount = context._same_state_count || 0
    if (currentState === context._last_processed_state) {
      context._same_state_count = sameStateCount + 1
    } else {
      context._same_state_count = 0
    }
    context._last_processed_state = currentState

    if ((context._same_state_count ?? 0) >= 10) {
      logger.error('Global loop protection triggered', {
        sessionId,
        state: currentState,
        consecutiveCount: context._same_state_count,
      })
      metrics.errors.push({
        type: 'error',
        message: `Global loop protection: state ${currentState} repeated ${context._same_state_count} times`,
        state: currentState,
      })
      context._same_state_count = 0
      context.state = 'DONE'
      currentState = 'DONE'
    }

    // 2. Execute handler for the current state
    const handler = this.handlers.get(currentState)
    if (!handler) {
      logger.error('No handler registered for state', { state: currentState, sessionId })
      metrics.errors.push({
        type: 'error',
        message: 'No handler registered for state',
        state: currentState,
      })
      metrics.contextSnapshot = {
        cliente_id: context.cliente_id,
        cliente_nome: context.cliente_nome,
        cliente_telefone: context.cliente_telefone,
        service_type: context.service_type,
        selected_date: context.selected_date,
        selected_time: context.selected_time,
        state: context.state,
      }
      return {
        response: TECHNICAL_ISSUE,
        state: currentState,
        state_before: stateBefore,
        metrics,
        cliente_id: context.cliente_id || undefined,
      }
    }

    logger.info('State machine processing', { sessionId, state: currentState })

    let result: HandlerResult | null = null
    const responses: string[] = []
    const handlerStartTime = Date.now()
    try {
      result = await withTimeout(
        handler(message, context, this.services, this.llm),
        HANDLER_TIMEOUT_MS,
        currentState
      )
      metrics.handlersExecuted.push({
        handler: `${currentState}Handler`,
        duration_ms: Date.now() - handlerStartTime,
      })
    } catch (err) {
      metrics.handlersExecuted.push({
        handler: `${currentState}Handler`,
        duration_ms: Date.now() - handlerStartTime,
      })
      const errorMessage = err instanceof Error ? err.message : String(err)
      logger.error('Handler threw an error', { state: currentState, sessionId, error: errorCode(err) })
      metrics.errors.push({ type: 'error', message: errorMessage, state: currentState })
      responses.push(TECHNICAL_ISSUE)
    }

    // 3. Apply context updates & transition (a failed handler keeps its own state)
    if (result) {
      if (result.contextUpdates) {
        metrics.extractedData = { ...metrics.extractedData, ...result.contextUpdates }
      }
      context = this.applyTransition(context, result)
      if (result.response) {
        responses.push(result.response)
      }
    }

    // 4. Chain silent (auto) transitions
    let autoTransitions = 0
    while (result?.silent && autoTransitions < MAX_AUTO_TRANSITIONS) {
      autoTransitions++
      const nextState = guardAccount(result.nextState, context)
      context.state = nextState

      const nextHandler = this.handlers.get(nextState)
      if (!nextHandler) {
        logger.error('No handler for silent-transition target state', {
          state: nextState,
          sessionId,
        })
        metrics.errors.push({
          type: 'error',
          message: 'No handler for silent-transition target state',
          state: nextState,
        })
        break
      }

      logger.info('Silent auto-transition', {
        sessionId,
        from: context.previousState,
        to: nextState,
        iteration: autoTransitions,
      })

      const silentHandlerStartTime = Date.now()
      try {
        result = await withTimeout(
          nextHandler('', context, this.services, this.llm),
          HANDLER_TIMEOUT_MS,
          nextState
        )
        metrics.handlersExecuted.push({
          handler: `${nextState}Handler`,
          duration_ms: Date.now() - silentHandlerStartTime,
        })
        // Track extracted data from silent transition contextUpdates
        if (result.contextUpdates) {
          metrics.extractedData = { ...metrics.extractedData, ...result.contextUpdates }
        }
      } catch (err) {
        const durationMs = Date.now() - silentHandlerStartTime
        metrics.handlersExecuted.push({
          handler: `${nextState}Handler`,
          duration_ms: durationMs,
        })
        const errorMessage = err instanceof Error ? err.message : String(err)
        logger.error('Silent handler threw an error', { state: nextState, sessionId, error: errorCode(err) })
        metrics.errors.push({
          type: 'error',
          message: errorMessage,
          state: nextState,
        })
        responses.push(TECHNICAL_ISSUE)
        result = null
        break
      }

      context = this.applyTransition(context, result)

      if (result.response) {
        responses.push(result.response)
      }
    }

    if (autoTransitions >= MAX_AUTO_TRANSITIONS) {
      logger.error('Max auto-transitions reached, breaking chain', {
        sessionId,
        lastState: context.state,
      })
      metrics.errors.push({
        type: 'warning',
        message: 'Max auto-transitions reached, breaking chain',
        state: context.state,
      })
    }

    const joined = responses.join('\n\n')
    let finalResponse = joined.trim() ? joined : TECHNICAL_ISSUE
    let finalState = context.state

    // Capture final context snapshot
    metrics.contextSnapshot = {
      cliente_id: context.cliente_id,
      cliente_nome: context.cliente_nome,
      cliente_telefone: context.cliente_telefone,
      service_type: context.service_type,
      selected_date: context.selected_date,
      selected_time: context.selected_time,
      state: context.state,
    }

    // The turn's metrics are written to the chat log and returned to the browser by /api/chat. The code's hash
    // and expiry (the code is 6 digits: the hash alone gives it away) and the unopened account's id stay in the
    // stored session only. This is the one place every copy that leaves the server comes from.
    delete metrics.extractedData.verify_code_hash
    delete metrics.extractedData.verify_expires_at
    delete metrics.extractedData.pending_cliente_id

    // Extract pending_conversion so we can forward it to the client, then
    // clear it from the persisted context to prevent duplicate fires on the
    // next turn.
    let conversion = context.pending_conversion ?? undefined
    context.pending_conversion = null

    // 5. Persist context
    let clienteId = context.cliente_id || undefined
    try {
      await this.services.updateSession(sessionId, context)
    } catch (err) {
      const errorMessage = err instanceof Error ? err.message : String(err)
      logger.error('Failed to persist session context', { sessionId, error: errorCode(err) })
      metrics.errors.push({
        type: 'warning',
        message: `Failed to persist session context: ${errorMessage}`,
      })
      // The phone was verified in this turn and the session did not keep it: the stored session is still closed,
      // so nothing read from the account is returned by this turn either: not the reply, not the extracted
      // data, not the id, and the transcript keeps the technical-problem reply.
      if (!wasVerified && context.phone_verified === true) {
        finalResponse = TECHNICAL_ISSUE
        finalState = stateBefore
        metrics.extractedData = {}
        metrics.contextSnapshot = { state: stateBefore }
        clienteId = undefined
        conversion = undefined
      }
    }

    // 6. Save messages (user + assistant)
    try {
      await Promise.all([
        this.services.saveMessage(sessionId, 'user', message, {
          state: currentState,
          previousState: context.previousState,
        }),
        this.services.saveMessage(sessionId, 'assistant', finalResponse, {
          state: finalState,
          previousState: currentState,
        }),
      ])
    } catch (err) {
      const errorMessage = err instanceof Error ? err.message : String(err)
      logger.error('Failed to persist messages', { sessionId, error: errorCode(err) })
      metrics.errors.push({
        type: 'warning',
        message: `Failed to persist messages: ${errorMessage}`,
      })
    }

    logger.info('State machine completed', {
      sessionId,
      initialState: currentState,
      finalState,
      autoTransitions,
      responseLength: finalResponse.length,
    })

    return {
      response: finalResponse,
      state: finalState,
      state_before: stateBefore,
      metrics,
      cliente_id: clienteId,
      conversion: conversion ?? undefined,
    }
  }

  // ─────────────────────────────────────────
  // Private helpers
  // ─────────────────────────────────────────

  /**
   * Apply a HandlerResult to the current context:
   * - Merge contextUpdates
   * - Track previousState
   * - Reset retry_count on state change
   * - Set the new state
   */
  private applyTransition(context: SessionContext, result: HandlerResult): SessionContext {
    const previousState = context.state
    const nextState = result.nextState

    // Merge any context updates from the handler (spread to avoid mutating the original)
    if (result.contextUpdates) {
      context = { ...context, ...result.contextUpdates }
    }

    // Track previous state
    context.previousState = previousState

    // Reset retry_count when moving to a genuinely new state,
    // UNLESS the handler explicitly set it in contextUpdates (e.g. GREETING counts itself as attempt 1).
    if (nextState !== previousState && !Object.prototype.hasOwnProperty.call(result.contextUpdates ?? {}, 'retry_count')) {
      context.retry_count = 0
    }

    // Set the new state
    context.state = nextState

    return context
  }

  /**
   * Returns a fresh default SessionContext.
   */
  private initializeContext(): SessionContext {
    return this.services.getDefaultContext()
  }
}
