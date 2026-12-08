/** Minutes since midnight right now in America/New_York: the company's clock, not the browser's. Pairs with `todayNY()`. */
export function minutesNowNY(now: Date = new Date()): number {
    const [hours, minutes] = new Intl.DateTimeFormat('en-GB', {
        timeZone: 'America/New_York',
        hour: '2-digit',
        minute: '2-digit',
        hourCycle: 'h23',
    }).format(now).split(':').map(Number)
    return hours * 60 + minutes
}
