import { resolveChatMode } from '../env'

jest.mock('@/lib/logger', () => ({ logger: { warn: jest.fn() } }))

describe('resolveChatMode', () => {
    it.each([
        ['lead', 'lead'],
        ['LEAD ', 'lead'],
        [' Full', 'full'],
        ['', 'full'],
        [undefined, 'full'],
        ['leads', 'full'],
    ])('%j -> %s', (raw, expected) => {
        expect(resolveChatMode(raw)).toBe(expected)
    })
})
