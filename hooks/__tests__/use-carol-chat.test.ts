jest.mock('nanoid', () => ({ nanoid: () => 'x' }))
jest.mock('@/components/tracking/tracking-provider', () => ({ useTracking: () => ({}) }))
jest.mock('@/lib/context/business-settings-context', () => ({ useBusinessSettings: () => ({}) }))

import { refusalTextForTest as text, typingDelayLeft } from '../use-carol-chat'

describe('typingDelayLeft: the typing dots wait only for what is left of the minimum', () => {
  it('a fast answer still shows the dots for the whole minimum, counted from the send', () => {
    expect(typingDelayLeft(1000, 2000, 1300)).toBe(1700) // answered in 300 ms
    expect(typingDelayLeft(1000, 1500, 1000)).toBe(1500) // answered at once
  })
  it('an answer slower than the minimum shows at once, with no wait on top', () => {
    expect(typingDelayLeft(1000, 2000, 3000)).toBe(0)
    expect(typingDelayLeft(1000, 2000, 9000)).toBe(0)
  })
})

const FIXED = 'Something went wrong. Please try again.'

describe('what the customer reads when the chat route refuses a message', () => {
  it("is the route's own sentence", async () => {
    expect(await text({ json: async () => ({ error: 'Message limit reached for this conversation. Please start a new chat.' }) }))
      .toBe('Message limit reached for this conversation. Please start a new chat.')
  })
  // During a deploy the proxy answers 502 with an HTML page: the parser's "Unexpected token '<'" is not for the customer
  it('is a fixed sentence when the body is not JSON, or holds no sentence', async () => {
    expect(await text({ json: async () => JSON.parse('<html>502 Bad Gateway</html>') })).toBe(FIXED)
    for (const body of [null, {}, { error: '' }, { error: { code: 500 } }, 'oops'])
      expect(await text({ json: async () => body })).toBe(FIXED)
  })
})
