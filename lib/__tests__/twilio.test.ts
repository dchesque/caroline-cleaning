const create = jest.fn().mockResolvedValue({ sid: 'SM1' })

jest.mock('twilio', () => jest.fn(() => ({ messages: { create } })))
jest.mock('@/lib/logger', () => ({ logger: { warn: jest.fn(), info: jest.fn(), error: jest.fn() } }))

process.env.TWILIO_ACCOUNT_SID = 'ACtest'
process.env.TWILIO_AUTH_TOKEN = 'test'
process.env.TWILIO_PHONE_NUMBER = '+15550000000'

import { sendSMS } from '../twilio'
import { logger } from '@/lib/logger'

describe('sendSMS destination', () => {
  it.each([
    ['7045551234', '+17045551234'],
    ['(704) 555-1234', '+17045551234'],
    ['17045551234', '+17045551234'],
    ['+5511999998888', '+5511999998888'],
  ])('%s -> %s', async (input, expected) => {
    create.mockClear()
    await sendSMS(input, 'hi')
    expect(create).toHaveBeenCalledWith(expect.objectContaining({ to: expected }))
  })
})

describe('sendSMS failure log', () => {
  it('carries the Twilio error code and status, never the message (it quotes the destination number)', async () => {
    create.mockReset()
    create.mockRejectedValue(Object.assign(new Error('The number +17045551234 is unverified. Trial accounts cannot send to it.'), { code: 21608, status: 400 }))

    const result = await sendSMS('7045551234', 'your verification code is 123456')
    expect(result.success).toBe(false)
    expect(create).toHaveBeenCalledTimes(1) // not a transient failure: no retry

    expect(logger.error).toHaveBeenCalledWith('[TWILIO] Send attempt failed', { attempt: 1, maxRetries: 3, code: 21608, status: 400 })
    const logged = JSON.stringify((['warn', 'info', 'error'] as const).flatMap(m => (logger[m] as jest.Mock).mock.calls))
    expect(logged).not.toMatch(/7045551234|unverified|123456/)
  })
})
