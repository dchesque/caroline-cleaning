import { minutesNowNY } from '../now-ny'

describe('minutesNowNY', () => {
    it('is the time in New York, whatever the clock of the machine', () => {
        expect(minutesNowNY(new Date('2026-12-08T03:30:00Z'))).toBe(22 * 60 + 30) // 22:30 the evening before (EST)
        expect(minutesNowNY(new Date('2026-07-01T16:05:00Z'))).toBe(12 * 60 + 5) // 12:05 (EDT)
        expect(minutesNowNY(new Date('2026-12-08T05:00:00Z'))).toBe(0) // midnight is 0, not 24:00
    })
})
