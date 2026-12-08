import twilio from 'twilio';
import { logger } from '@/lib/logger';
import { normalizePhone } from '@/lib/formatters';

const accountSid = process.env.TWILIO_ACCOUNT_SID;
const authToken = process.env.TWILIO_AUTH_TOKEN;
const fromPhone = process.env.TWILIO_PHONE_NUMBER;

const client = accountSid && authToken ? twilio(accountSid, authToken) : null;

const MAX_RETRIES = 3;
const BASE_DELAY_MS = 1000;

function delay(ms: number): Promise<void> {
  return new Promise(resolve => setTimeout(resolve, ms));
}

export async function sendSMS(to: string, body: string, useWhatsApp: boolean = false) {
  if (!client || !fromPhone) {
    logger.warn('[TWILIO] Credentials not configured. Message not sent:', { bodyLength: body.length });
    return { success: false, error: 'Twilio not configured' };
  }

  // US numbers are stored as 10 digits; anything else keeps its own country code.
  const us = normalizePhone(to);
  const formattedTo = us ? `+1${us}` : `+${to.replace(/\D/g, '')}`;
  let lastError: string = 'Unknown error';

  for (let attempt = 1; attempt <= MAX_RETRIES; attempt++) {
    try {
      const message = await client.messages.create({
        body,
        from: useWhatsApp ? `whatsapp:${fromPhone}` : fromPhone,
        to: useWhatsApp ? `whatsapp:${formattedTo}` : formattedTo,
      });

      if (attempt > 1) {
        logger.info('[TWILIO] Message sent after retry', { attempt, sid: message.sid });
      }

      return { success: true, messageSid: message.sid };
    } catch (error) {
      lastError = error instanceof Error ? error.message : 'SMS send failed';
      // Twilio's message quotes the destination number: only its error code and HTTP status are logged
      const { code, status } = (error ?? {}) as { code?: unknown; status?: unknown };
      logger.error('[TWILIO] Send attempt failed', {
        attempt,
        maxRetries: MAX_RETRIES,
        code,
        status,
      });

      // Don't retry on non-transient errors
      if (error instanceof Error && (
        lastError.includes('is not a valid phone number') ||
        lastError.includes('unverified') ||
        lastError.includes('blacklisted')
      )) {
        break;
      }

      if (attempt < MAX_RETRIES) {
        await delay(BASE_DELAY_MS * Math.pow(2, attempt - 1));
      }
    }
  }

  return { success: false, error: lastError };
}
