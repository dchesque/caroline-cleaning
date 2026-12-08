import { eachDayOfInterval, endOfMonth, endOfWeek, format, startOfMonth, startOfWeek } from 'date-fns'
import { loadedRange } from '../range'

const iso = (d: Date) => format(d, 'yyyy-MM-dd')

describe('loadedRange', () => {
    it('is the month on screen plus a week on each side', () => {
        expect(loadedRange(new Date(2026, 11, 8))).toEqual({ from: '2026-11-24', to: '2027-01-07' })
        expect(loadedRange(new Date(2028, 1, 29))).toEqual({ from: '2028-01-25', to: '2028-03-07' })
    })

    it('is the same for every day of a month, so moving inside the month loads nothing again', () => {
        const month = eachDayOfInterval({ start: new Date(2026, 11, 1), end: new Date(2026, 11, 31) })
        expect(new Set(month.map(day => JSON.stringify(loadedRange(day)))).size).toBe(1)
    })

    it('holds the whole week of any day of the month (week view) and the whole month (month view)', () => {
        for (const first of [new Date(2026, 7, 1), new Date(2026, 10, 1), new Date(2027, 1, 1), new Date(2027, 4, 1)]) {
            const { from, to } = loadedRange(first)
            expect(from <= iso(startOfMonth(first)) && iso(endOfMonth(first)) <= to).toBe(true)
            for (const day of eachDayOfInterval({ start: first, end: endOfMonth(first) })) {
                expect(from <= iso(startOfWeek(day))).toBe(true)
                expect(iso(endOfWeek(day)) <= to).toBe(true)
            }
        }
    })
})
