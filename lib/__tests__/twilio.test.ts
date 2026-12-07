const create = jest.fn().mockResolvedValue({ sid: 'SM1' })

jest.mock('twilio', () => jest.fn(() => ({ messages: { create } })))
jest.mock('@/lib/logger', () => ({ logger: { warn: jest.fn(), info: jest.fn(), error: jest.fn() } }))

process.env.TWILIO_ACCOUNT_SID = 'ACtest'
process.env.TWILIO_AUTH_TOKEN = 'test'
process.env.TWILIO_PHONE_NUMBER = '+15550000000'

import { sendSMS } from '../twilio'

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
