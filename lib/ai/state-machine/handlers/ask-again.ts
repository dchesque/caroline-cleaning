// lib/ai/state-machine/handlers/ask-again.ts
// An answer that was not understood: repeat the step's question and count the try.
// At MAX_COLLECTION_RETRIES offer a call back. Nothing else happens.

import type { CarolState, HandlerResult, SessionContext } from '../types'
import { MAX_COLLECTION_RETRIES } from '../types'
import { REPLIES } from '../../replies'
import type { CarolLLM } from '../../llm'
import { isNegated, parseDate, parseYesNo, type Polarity } from '../parsers'
import { todayNY } from '@/lib/utils'

/** "no problem", "that's fine": on a question about cancelling or moving a visit they could mean yes or no. */
export const UNCLEAR_REASSURANCE = /\bno (?:problem|worries)\b|\b(?:that'?s|it'?s|that is|it is) fine\b/

export function askAgain(context: SessionContext, state: CarolState, question: string): HandlerResult {
  const retries = (context.retry_count || 0) + 1
  if (retries >= MAX_COLLECTION_RETRIES) {
    return {
      nextState: 'ASK_CALLBACK_TIME',
      response: REPLIES.callback_offer({}),
      contextUpdates: { retry_count: 0 },
    }
  }
  return { nextState: state, response: question, contextUpdates: { retry_count: retries } }
}

/**
 * yes / no / correction, read by code. `polarity` adds what the question itself makes a yes or a no.
 * The model is only a fallback (`model: false` for steps that write: it is never asked there), and
 * only a reply that is exactly one of the options counts; "unclear" is an option.
 */
export async function readYesNo(
  message: string,
  llm: CarolLLM,
  opts: { polarity?: Polarity; model?: boolean } = {},
): Promise<'yes' | 'no' | 'correction' | null> {
  const parsed = parseYesNo(message, opts.polarity)
  // A question is never a yes: do not let the model turn "what does it include?" into one
  if (parsed || opts.model === false || !message.trim() || message.includes('?')) return parsed
  const intent = await llm.classifyIntent(message, ['yes', 'no', 'correction', 'unclear'], { exact: true })
  return intent === 'yes' || intent === 'no' || intent === 'correction' ? intent : null
}

/** A date from the customer's words. NOT yet validated: pass it through `validDate`. */
export async function readDate(message: string, llm: CarolLLM): Promise<string | null> {
  // "not friday": no date is read from it, by code or by the model
  if (isNegated(message)) return null
  const parsed = parseDate(message, todayNY())
  if (parsed) return parsed
  const extracted = await llm.extract('date', message)
  return extracted?.date ?? null
}
