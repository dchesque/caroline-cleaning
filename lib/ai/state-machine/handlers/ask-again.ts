// lib/ai/state-machine/handlers/ask-again.ts
// An answer that was not understood: repeat the step's question and count the try.
// At MAX_COLLECTION_RETRIES offer a call back. Nothing else happens.

import type { CarolState, HandlerResult, SessionContext } from '../types'
import { MAX_COLLECTION_RETRIES } from '../types'
import type { CarolLLM } from '../../llm'
import { parseDate, parseYesNo } from '../parsers'
import { todayNY } from '@/lib/utils'

export function askAgain(context: SessionContext, state: CarolState, question: string): HandlerResult {
  const retries = (context.retry_count || 0) + 1
  if (retries >= MAX_COLLECTION_RETRIES) {
    return {
      nextState: 'ASK_CALLBACK_TIME',
      response: "I'm having trouble understanding. Would you like someone to call you back?",
      contextUpdates: { retry_count: 0 },
    }
  }
  return { nextState: state, response: question, contextUpdates: { retry_count: retries } }
}

/** yes / no / correction: the parser first, the model only for what the parser could not read. */
export async function readYesNo(
  message: string,
  llm: CarolLLM,
): Promise<'yes' | 'no' | 'correction' | null> {
  const parsed = parseYesNo(message)
  // A question is never a yes: do not let the model turn "what does it include?" into one
  if (parsed || !message.trim() || message.includes('?')) return parsed
  const intent = await llm.classifyIntent(message, ['yes', 'no', 'correction'])
  return intent === 'yes' || intent === 'no' || intent === 'correction' ? intent : null
}

/** A date from the customer's words. NOT yet validated: pass it through `validDate`. */
export async function readDate(message: string, llm: CarolLLM): Promise<string | null> {
  const parsed = parseDate(message, todayNY())
  if (parsed) return parsed
  const extracted = await llm.extract('date', message)
  return extracted?.date ?? null
}
