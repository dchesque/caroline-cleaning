import {
  parseYesNo, parseDate, mentionedWeekday, validDate, parseTime, parseIndex,
  parseServiceType, parseChannel, parseClockTime, normalizeClock,
} from '../parsers'

const T = '2026-12-07' // Monday

describe('parseYesNo', () => {
  it('yes', () => {
    for (const s of ['yes', 'Yes!', 'yep', 'yeah that works', 'sounds good', 'correct', 'ok', 'sure', 'book it', '👍', 'sim', 'yep that works', 'no problem']) {
      expect(parseYesNo(s)).toBe('yes')
    }
  })
  it('no', () => {
    for (const s of ['no', 'nope', 'cancel', "don't book it", 'nah', 'não']) expect(parseYesNo(s)).toBe('no')
  })
  it('correction wins over a leading no/yes', () => {
    for (const s of ['no wait, make it 3pm', 'change the date', 'wrong address', 'actually tuesday', 'yes but change the time']) {
      expect(parseYesNo(s)).toBe('correction')
    }
  })
  it('null when unclear, and whole words only', () => {
    for (const s of ['what does it include?', 'maybe', 'how long does it take', 'I know', 'nothing', 'yesterday', 'note', '', 'yes, cancel it']) {
      expect(parseYesNo(s)).toBeNull()
    }
  })
})

describe('parseDate / validDate', () => {
  it('parses', () => {
    expect(parseDate('tomorrow', T)).toBe('2026-12-08')
    expect(parseDate('friday', T)).toBe('2026-12-11')
    expect(parseDate('next monday', T)).toBe('2026-12-14')
    expect(parseDate('monday', T)).toBe('2026-12-14')
    expect(parseDate('12/15', T)).toBe('2026-12-15')
    expect(parseDate('1/5', T)).toBe('2027-01-05')
    expect(parseDate('12/15/2026', T)).toBe('2026-12-15')
    expect(parseDate('2026-12-15', T)).toBe('2026-12-15')
    expect(parseDate('Dec 14th', T)).toBe('2026-12-14')
    expect(parseDate('December 14', T)).toBe('2026-12-14')
    expect(parseDate('the 15th', T)).toBe('2026-12-15')
    expect(parseDate('sometime soon', T)).toBeNull()
    expect(parseDate('2/30', T)).toBeNull()
    expect(parseDate('monday or tuesday', T)).toBeNull()
  })
  it('mentionedWeekday', () => {
    expect(mentionedWeekday('next friday')).toBe(5)
    expect(mentionedWeekday('Dec 14')).toBeNull()
  })
  it('validDate is the last gate', () => {
    expect(validDate('2026-12-11', T, 'next friday')).toBe('2026-12-11')
    expect(validDate('2026-12-10', T, 'next friday')).toBeNull()
    expect(validDate('2026-12-13', T, 'the 13th')).toBeNull()
    expect(validDate('2026-12-07', T, 'today')).toBeNull()
    expect(validDate('2026-12-01', T, '')).toBeNull()
    expect(validDate('2027-06-01', T, 'june 1')).toBeNull()
    expect(validDate('2026-02-30', T, '')).toBeNull()
    expect(validDate('12/11', T, '')).toBeNull()
    expect(validDate(null, T, '')).toBeNull()
  })
})

describe('parseTime / parseIndex', () => {
  const slots = ['10:00', '14:00']
  it('parseTime', () => {
    expect(parseTime('2pm', slots)).toBe('14:00')
    expect(parseTime('2:00 PM', slots)).toBe('14:00')
    expect(parseTime('14:00', slots)).toBe('14:00')
    expect(parseTime('at 10', slots)).toBe('10:00')
    expect(parseTime('at 2', slots)).toBe('14:00')
    expect(parseTime('the first one', slots)).toBe('10:00')
    expect(parseTime('2', slots)).toBe('14:00')
    expect(parseTime('3pm', slots)).toBeNull()
    expect(parseTime('at 2', ['02:00', '14:00'])).toBeNull()
    expect(parseTime('hello', slots)).toBeNull()
  })
  it('parseClockTime', () => {
    expect(parseClockTime('call me at 3:30 pm')).toBe('15:30')
    expect(parseClockTime('at 3')).toBeNull()
  })
  it('parseIndex', () => {
    expect(parseIndex('the second one', 3)).toBe(1)
    expect(parseIndex('#2', 3)).toBe(1)
    expect(parseIndex('1', 3)).toBe(0)
    expect(parseIndex('last', 3)).toBe(2)
    expect(parseIndex('4', 3)).toBeNull()
    expect(parseIndex('Dec 3', 3)).toBeNull()
    expect(parseIndex('hello', 3)).toBeNull()
  })
})

describe('parseServiceType / parseChannel', () => {
  it('service', () => {
    expect(parseServiceType('I need a deep clean before guests')).toBe('deep')
    expect(parseServiceType('moving out next week')).toBe('move_in_out')
    expect(parseServiceType('after a renovation')).toBe('post_construction')
    expect(parseServiceType('weekly please')).toBe('regular')
    expect(parseServiceType('a free estimate')).toBe('visit')
    expect(parseServiceType('regular visit')).toBe('regular')
    expect(parseServiceType('deep or regular')).toBeNull()
    expect(parseServiceType('hello')).toBeNull()
  })
  it('channel', () => {
    expect(parseChannel('WhatsApp please')).toBe('whatsapp')
    expect(parseChannel('text me')).toBe('sms')
    expect(parseChannel('sms or whatsapp')).toBeNull()
  })
})

describe('normalizeClock', () => {
  it.each([['9:00', '09:00'], ['09:00', '09:00'], ['14:00:00', '14:00']])('%s', (a, b) => expect(normalizeClock(a)).toBe(b))
  it.each(['2pm', '25:00', '10:75', '', null, undefined])('%s is not a clock time', v => expect(normalizeClock(v)).toBeNull())
})
