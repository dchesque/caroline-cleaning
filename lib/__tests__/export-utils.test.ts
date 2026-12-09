import { escapeHtml, escapeCSV } from '../export-utils'

describe('escapeHtml', () => {
  it('escapes tags', () => {
    expect(escapeHtml('<img src=x onerror=alert(1)>')).toBe('&lt;img src=x onerror=alert(1)&gt;')
  })
  it('escapes quotes and ampersands', () => {
    expect(escapeHtml(`"a" & 'b'`)).toBe('&quot;a&quot; &amp; &#39;b&#39;')
  })
  it('returns empty string for null', () => {
    expect(escapeHtml(null)).toBe('')
  })
})

describe('escapeCSV', () => {
  it('quotes and doubles quotes', () => {
    expect(escapeCSV('say "hi", ok')).toBe('"say ""hi"", ok"')
  })
  it('neutralises formulas', () => {
    expect(escapeCSV('=SUM(A1)')).toBe(`"'=SUM(A1)"`)
  })
  it('leaves plain text unchanged', () => {
    expect(escapeCSV('plain')).toBe('plain')
  })
  it('handles null and undefined', () => {
    expect(escapeCSV(null)).toBe('')
    expect(escapeCSV(undefined)).toBe('')
  })
  it('keeps numbers numeric', () => {
    expect(escapeCSV(-12.5)).toBe('-12.5')
  })
})
