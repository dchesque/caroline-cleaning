import { addDays, endOfMonth, format, startOfMonth, subDays } from 'date-fns'

/**
 * The days the Agenda asks the database for when `date` is on screen: its whole month plus a week on each
 * side, so the week view of any day of the month is complete. The same for every day of a month.
 */
export function loadedRange(date: Date): { from: string; to: string } {
    return {
        from: format(subDays(startOfMonth(date), 7), 'yyyy-MM-dd'),
        to: format(addDays(endOfMonth(date), 7), 'yyyy-MM-dd'),
    }
}
