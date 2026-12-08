// lib/ai/state-machine/handlers/callback.ts

import type { StateHandler } from '../types'
import { parseClockTime } from '../parsers'
import { ANY_TIME } from '../../replies'
import { fireServerConversion } from '@/lib/tracking/server'

/** Answers with no time in them before the call back is scheduled without one. */
const MAX_TIME_TRIES = 2

/**
 * ASK_CALLBACK_TIME: Ask the user when they'd like to receive a callback.
 */
export const handleAskCallbackTime: StateHandler = async (_message, _context, _services, llm) => {
  const response = await llm.generate('ask_callback_time', {})

  return {
    nextState: 'SCHEDULE_CALLBACK',
    response,
    // The tries of an earlier call back do not count for this one
    contextUpdates: { _callback_retries: 0 },
  }
}

/**
 * SCHEDULE_CALLBACK: Extract the preferred callback time and schedule it.
 */
export const handleScheduleCallback: StateHandler = async (message, context, services, llm) => {
  // "3pm" / "15:00" by code; the model only for what code cannot read, and its HH:MM is schema-checked
  // The time is a hint for a person ("3 or so", "between 2pm and 4pm"), so no unclear-guard here
  let preferredTime = parseClockTime(message) ?? (await llm.extract('callback_time', message))?.time ?? null

  if (!preferredTime) {
    const retries = (context._callback_retries || 0) + 1
    if (retries < MAX_TIME_TRIES) {
      // Stay in SCHEDULE_CALLBACK so the user's next reply (the actual time) is processed here,
      // not swallowed by ASK_CALLBACK_TIME which only generates a prompt.
      return {
        nextState: 'SCHEDULE_CALLBACK',
        response: await llm.generate('ask_callback_time_again', {}),
        contextUpdates: { _callback_retries: retries },
      }
    }
    // Still no time: the customer asked for the call, so it is scheduled and the team picks the time. Never a loop.
    preferredTime = ANY_TIME
  }

  if (!context.cliente_telefone) {
    const response = await llm.generate('callback_need_phone', {})
    return {
      nextState: 'COLLECT_PHONE',
      response,
    }
  }

  let result
  try {
    result = await services.scheduleCallback({
      client_id: context.cliente_id,
      phone: context.cliente_telefone,
      preferred_time: preferredTime,
      notes: 'Callback requested via chat.',
    })

    if (result.status === 'error') {
      return {
        nextState: 'DETECT_INTENT',
        response: await llm.generate('callback_error', {}),
      }
    }
  } catch {
    return {
      nextState: 'DETECT_INTENT',
      response: await llm.generate('callback_error', {}),
    }
  }

  if (result.status === 'scheduled') {
    const response = await llm.generate('callback_scheduled', {
      name: context.cliente_nome,
      time: preferredTime,
    })

    // Fire Contact conversion (Meta CAPI + eventId for client dedup)
    const conversion = fireServerConversion({
      eventName: 'Contact',
      userData: {
        phone: context.cliente_telefone ?? undefined,
        first_name: context.cliente_nome ?? undefined,
        country: 'us',
      },
      customData: {
        content_name: 'Callback Requested',
        content_category: 'callback',
      },
      browserContext: context.browser_context,
    })

    return {
      nextState: 'DONE',
      response,
      contextUpdates: {
        _callback_retries: 0,
        pending_conversion: {
          eventId: conversion.eventId,
          eventName: conversion.eventName,
          userData: conversion.userData as Record<string, unknown>,
          customData: conversion.customData as Record<string, unknown>,
        },
      },
    }
  }

  // Error scheduling
  const response = await llm.generate('callback_error', {})

  return {
    nextState: 'DETECT_INTENT',
    response,
  }
}
