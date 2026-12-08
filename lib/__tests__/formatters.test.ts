import { normalizePhone, contactHref, formatPhoneUS, phoneSearchTerm, isValidPhoneUS, serviceAreaText, firstChatMessage } from '../formatters'
import { DEFAULT_SETTINGS } from '../business-config'

describe('firstChatMessage', () => {
  const q = 'To get started, could you share your phone number with me?'
  it('drops the closing question of the previous default greeting', () => {
    expect(firstChatMessage("Hi! I'm Carol from Chesque Premium Cleaning. How can I help you today?", q))
      .toBe(`Hi! I'm Carol from Chesque Premium Cleaning. ${q}`)
    expect(firstChatMessage('Hello. HOW CAN I HELP YOU TODAY?  \n', q)).toBe(`Hello. ${q}`)
  })
  it('keeps the current default and custom greetings as they are', () => {
    expect(firstChatMessage(DEFAULT_SETTINGS.ai_greeting, q)).toBe(`Hi there! I'm Carol from Chesque Premium Cleaning 😊 ${q}`)
    expect(firstChatMessage('Welcome! How can I help you today? We are local.', q)).toBe(`Welcome! How can I help you today? We are local. ${q}`)
  })
  it('is only the question when the greeting is empty', () => {
    expect(firstChatMessage('', q)).toBe(q)
    expect(firstChatMessage(undefined, q)).toBe(q)
  })
})

describe('serviceAreaText', () => {
  const areas = [
    { cidade: 'Fort Mill', estado: 'SC' },
    { cidade: 'Fort Mill', estado: 'SC' },
    { cidade: 'Charlotte', estado: 'NC' },
    { cidade: 'Pineville', estado: null },
    { cidade: null, estado: 'NC' },
  ]
  it('joins distinct cities, with or without the state', () => {
    expect(serviceAreaText(areas)).toBe('Fort Mill, SC, Charlotte, NC & Pineville')
    expect(serviceAreaText(areas, false)).toBe('Fort Mill, Charlotte & Pineville')
    expect(serviceAreaText(areas.slice(0, 2))).toBe('Fort Mill, SC')
  })
  it('is empty when there is no area', () => {
    expect(serviceAreaText([])).toBe('')
  })
})

describe('isValidPhoneUS', () => {
  it('agrees with normalizePhone', () => {
    expect(isValidPhoneUS('(704) 555-1234')).toBe(true)
    expect(isValidPhoneUS('+1 704 555 1234')).toBe(true)
    expect(isValidPhoneUS('704555123')).toBe(false)
    expect(isValidPhoneUS('27045551234')).toBe(false)
  })
})

describe('normalizePhone', () => {
  it('strips mask and +1 to exactly 10 digits', () => {
    expect(normalizePhone('(704) 555-1234')).toBe('7045551234')
    expect(normalizePhone('+1 704.555.1234')).toBe('7045551234')
    expect(normalizePhone('17045551234')).toBe('7045551234')
  })

  it('returns null for anything else', () => {
    expect(normalizePhone('704555123')).toBeNull()
    expect(normalizePhone('27045551234')).toBeNull()
    expect(normalizePhone('')).toBeNull()
  })
})

describe('formatPhoneUS', () => {
  it('formats 10 digits', () => {
    expect(formatPhoneUS('7045551234')).toBe('(704) 555-1234')
  })

  it('tolerates null/undefined and legacy 11-digit values', () => {
    expect(formatPhoneUS(null)).toBe('')
    expect(formatPhoneUS(undefined)).toBe('')
    expect(formatPhoneUS('17045551234')).toBe('(704) 555-1234')
  })
})

describe('phoneSearchTerm', () => {
  it('reduces phone-like terms to digits', () => {
    expect(phoneSearchTerm('(704) 555')).toBe('704555')
    expect(phoneSearchTerm('704-555-1234')).toBe('7045551234')
    expect(phoneSearchTerm('+1 704 555 1234')).toBe('7045551234')
  })

  it('leaves other terms unchanged', () => {
    expect(phoneSearchTerm('Maria')).toBe('Maria')
    expect(phoneSearchTerm('12 Oak St')).toBe('12 Oak St')
    expect(phoneSearchTerm('70')).toBe('70')
  })
})

describe('contactHref', () => {
  it('builds +1 links for valid US phones', () => {
    expect(contactHref('tel', '(704) 555-1234')).toBe('tel:+17045551234')
    expect(contactHref('sms', '+17045551234')).toBe('sms:+17045551234')
  })

  it('returns null for invalid or empty phones', () => {
    expect(contactHref('tel', '704555')).toBeNull()
    expect(contactHref('sms', '')).toBeNull()
    expect(contactHref('sms', undefined)).toBeNull()
  })
})
