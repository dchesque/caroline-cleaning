import { getDateRange, toTimestampBounds } from '../date-range'

describe('getDateRange', () => {
  it('month has the real last day', () => {
    expect(getDateRange('month', '2026-11-15')).toEqual({ start: '2026-11-01', end: '2026-11-30' })
    expect(getDateRange('month', '2028-02-10')).toEqual({ start: '2028-02-01', end: '2028-02-29' })
  })
  it('last_month crosses the year and month ends', () => {
    expect(getDateRange('last_month', '2026-01-10')).toEqual({ start: '2025-12-01', end: '2025-12-31' })
    expect(getDateRange('last_month', '2026-03-31')).toEqual({ start: '2026-02-01', end: '2026-02-28' })
  })
  it('rolling windows include today', () => {
    expect(getDateRange('last_30', '2026-12-07')).toEqual({ start: '2026-11-08', end: '2026-12-07' })
    expect(getDateRange('last_90', '2026-12-07')).toEqual({ start: '2026-09-09', end: '2026-12-07' })
  })
  it('today, week, quarter, year', () => {
    expect(getDateRange('today', '2026-12-07')).toEqual({ start: '2026-12-07', end: '2026-12-07' })
    expect(getDateRange('week', '2026-12-09')).toEqual({ start: '2026-12-06', end: '2026-12-12' })
    expect(getDateRange('quarter', '2026-12-07')).toEqual({ start: '2026-10-01', end: '2026-12-31' })
    expect(getDateRange('year', '2026-12-07')).toEqual({ start: '2026-01-01', end: '2026-12-31' })
  })
})

describe('toTimestampBounds', () => {
  it('covers whole New York days, DST aware', () => {
    expect(toTimestampBounds({ start: '2026-12-07', end: '2026-12-07' })).toEqual({ from: '2026-12-07T05:00:00.000Z', to: '2026-12-08T05:00:00.000Z' })
    expect(toTimestampBounds({ start: '2026-07-01', end: '2026-07-31' })).toEqual({ from: '2026-07-01T04:00:00.000Z', to: '2026-08-01T04:00:00.000Z' })
  })
})
describe('toTimestampBounds DST edges', () => {
  it('spring forward 2026-03-08 is a 23h day', () => {
    expect(toTimestampBounds({ start: '2026-03-08', end: '2026-03-08' })).toEqual({ from: '2026-03-08T05:00:00.000Z', to: '2026-03-09T04:00:00.000Z' })
  })
  it('fall back 2026-11-01 is a 25h day', () => {
    expect(toTimestampBounds({ start: '2026-11-01', end: '2026-11-01' })).toEqual({ from: '2026-11-01T04:00:00.000Z', to: '2026-11-02T05:00:00.000Z' })
  })
  it('a range ending 2026-12-31 closes at the next year NY midnight', () => {
    expect(toTimestampBounds({ start: '2026-01-01', end: '2026-12-31' })).toEqual({ from: '2026-01-01T05:00:00.000Z', to: '2027-01-01T05:00:00.000Z' })
  })
})
describe('month based windows', () => {
  it('last_7 and last N months', () => {
    expect(getDateRange('last_7', '2026-12-07')).toEqual({ start: '2026-12-01', end: '2026-12-07' })
    expect(getDateRange('last_3_months', '2026-01-15')).toEqual({ start: '2025-11-01', end: '2026-01-31' })
    expect(getDateRange('last_12_months', '2026-12-07')).toEqual({ start: '2026-01-01', end: '2026-12-31' })
  })
})
