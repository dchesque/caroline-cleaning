import {
  parseYesNo, parseDate, mentionedWeekday, validDate, parseTime, parseIndex,
  parseServiceType, parseChannel, parseClockTime, normalizeClock, dateProblem, parseDecline, timeIsUnclear,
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

// ── Fix round 1: a parser answers only when the WHOLE message supports it ──

describe('parseYesNo reads the whole message', () => {
  it.each([
    ['that isn\'t correct', 'correction'], ["I can't do it", 'no'], ['ok keep it', null], ["it's fine, keep it", null],
    ['I don\'t know', null], ['why not', null], ['not sure', null], ['maybe', null],
    ['no, 3pm', 'correction'], ['no, tuesday', 'correction'], ["no, it's 704-555-9999", 'correction'],
    ['yes please cancel it', null], ['yes cancel', null], ['y', 'yes'], ['n', 'no'], ['no thanks', 'no'],
    ['yes please', 'yes'], ['do nothing', null], ['do not book it', 'no'], ['yes that works for me, thanks', 'yes'],
    ['I think so, yes, but could you also tell me whether the cleaners bring their own vacuum and what products you use', null],
  ])('%s -> %s', (text, want) => expect(parseYesNo(text as string)).toBe(want))

  it('a long message with a yes in it is null', () => {
    expect(parseYesNo(`${'blah '.repeat(98)}yes`)).toBeNull()
  })

  it('polarity: what the question makes a yes or a no', () => {
    const cancel = { yes: /\bcancel\b/, no: /\b(?:keep|leave)\b|\bnever ?mind\b/ }
    for (const s of ['cancel it', 'cancel', 'please cancel', 'yes cancel', 'go ahead']) expect(parseYesNo(s, cancel)).toBe('yes')
    for (const s of ['keep it', 'leave it', "don't cancel", 'no keep it', 'never mind']) expect(parseYesNo(s, cancel)).toBe('no')
    expect(parseYesNo('yes keep it', cancel)).toBeNull()
    const move = { yes: /\b(?:change|reschedule|move)\b/, no: /\b(?:keep|leave)\b|\bnever ?mind\b/ }
    for (const s of ['change it', 'reschedule', 'move it', 'yes, change it']) expect(parseYesNo(s, move)).toBe('yes')
    for (const s of ['keep it', 'leave it']) expect(parseYesNo(s, move)).toBe('no')
  })
})

describe('parseTime: a digit is an hour, never a position', () => {
  const three = ['09:00', '10:00', '14:00']
  it.each([['2', '14:00'], ['1', null], ['3', null], ['9', '09:00'], ['10', '10:00'], ['at 2', '14:00']])(
    '%s with 09/10/14 -> %s', (text, want) => expect(parseTime(text as string, three)).toBe(want))
  it('two slots that the hour could mean -> null', () => expect(parseTime('2', ['02:00', '14:00'])).toBeNull())
  it('positions only by word', () => {
    expect(parseTime('first', three)).toBe('09:00')
    expect(parseTime('the second one', three)).toBe('10:00')
    expect(parseTime('last one', three)).toBe('14:00')
    expect(parseTime('the first one at 2pm', three)).toBeNull() // the two disagree
    expect(parseTime('2pm or 10am', three)).toBeNull()
  })
})

describe('parseDate: one cue, the whole message', () => {
  it.each([
    ['friday the 18th', '2026-12-18'], ['the day after tomorrow', '2026-12-09'],
    ['friday next week', null], ['a week from friday', null], ['friday after next', null],
    ['tomorrow or friday', null], ['tomorrow the 20th', null], ['friday the 17th', null],
    ['monday at 2pm', '2026-12-14'], ['tomorrow at 3', '2026-12-08'], ['sat', '2026-12-12'], ['sun', '2026-12-13'],
    ['dec 14 or 15', null], ['friday dec 18', '2026-12-18'], ['friday dec 19', null], ['next week', null],
  ])('%s -> %s', (text, want) => expect(parseDate(text as string, T)).toBe(want))
  it('weekday abbreviations', () => {
    for (const [s, d] of [['mon', 1], ['tue', 2], ['tues', 2], ['wed', 3], ['thu', 4], ['thur', 4], ['thurs', 4], ['fri', 5], ['sat', 6], ['sun', 0]] as const) {
      expect(mentionedWeekday(s)).toBe(d)
    }
  })
  it('dateProblem says why', () => {
    expect(dateProblem('2026-12-07', T, 'today')).toBe('today')
    expect(dateProblem('2026-12-01', T, '')).toBe('past')
    expect(dateProblem('2026-12-13', T, '')).toBe('sunday')
    expect(dateProblem('2027-06-01', T, '')).toBe('too_far')
    expect(dateProblem('2026-12-10', T, 'friday')).toBe('weekday')
    expect(dateProblem('2026-12-11', T, 'friday')).toBeNull()
  })
})

describe('parseIndex: a date or a clock is not a position', () => {
  it.each([['december 3rd', null], ['the one at 2pm', null], ['3rd of december', null], ['the 3rd one', 2], ['may I take the first', 0]])(
    '%s -> %s', (text, want) => expect(parseIndex(text as string, 3)).toBe(want))
})

// ── Fix round 2 ──

describe('round 2: parseYesNo filler, assent phrases, polarity', () => {
  it.each([
    ['go ahead and book it', 'yes'], ['alright', 'yes'], ['yes, my appointment is fine', 'yes'], ["I'm sure, do it", 'yes'],
    ['no, that\'s right', null], ['no, sounds good', null], ['not right now', 'no'], ['yes?', null], ['ok?', null],
    ['sure?', null], ["don't book it", 'no'], ['yes, everything looks good', 'yes'],
  ])('%s -> %s', (text, want) => expect(parseYesNo(text as string)).toBe(want))

  it('polarity with filler, and the controller decision on reassurance', () => {
    const cancel = { yes: /\bcancel\b/, no: /\b(?:keep|leave)\b|\bnever ?mind\b/, unclear: /\bno (?:problem|worries)\b|\b(?:that'?s|it'?s|that is|it is) fine\b/ }
    for (const s of ['I want to cancel', 'cancel my appointment']) expect(parseYesNo(s, cancel)).toBe('yes')
    for (const s of ["I'll keep it", 'I want to keep it']) expect(parseYesNo(s, cancel)).toBe('no')
    for (const s of ['no worries', 'no problem', "that's fine", "it's fine"]) expect(parseYesNo(s, cancel)).toBeNull()
    // the same words on the booking summary stay a yes
    expect(parseYesNo('no problem')).toBe('yes')
  })
})

describe('round 2: add-on declines', () => {
  it.each(['no', 'no extras', 'no add-ons', 'none, thanks', 'nothing else', 'skip that', "no I'm good", 'skip', 'no thanks'])(
    '%s declines', s => expect(parseDecline(s)).toBe(true))
  it.each(['no fridge, just the oven', 'the oven', 'yes', 'nothing but the oven'])('%s does not', s => expect(parseDecline(s)).toBe(false))
})

describe('round 2: negated or multiple times never select a slot', () => {
  const slots = ['10:00', '14:00']
  it.each(['not 2pm', 'anything but 2', '2pm or 10am', "can't do 2pm", 'first or last', '10 or 2'])('%s -> null', s => {
    expect(parseTime(s, slots)).toBeNull()
    expect(parseClockTime(s)).toBeNull()
    expect(timeIsUnclear(s)).toBe(true)
  })
  it('a plain time is not unclear', () => expect(timeIsUnclear('2pm please')).toBe(false))
})

describe('round 2: dates', () => {
  it.each([['not friday', null], ["can't do friday", null], ['anything but monday', null], ['next sat', '2026-12-12'], ['sat', '2026-12-12'],
    ['on sun', '2026-12-13'], ['I sat there', null], ['friday the 18th', '2026-12-18']])(
    '%s -> %s', (text, want) => expect(parseDate(text as string, T)).toBe(want))
  it('sat/sun inside a sentence are not weekdays', () => {
    expect(mentionedWeekday('we sat down and the sun was out')).toBeNull()
    expect(mentionedWeekday('this sun')).toBe(0)
  })
  it('weekday + day of month looks only ~31 days ahead', () => {
    expect(parseDate('friday the 19th', T)).toBeNull() // next such date is 2027-02-19, 74 days away
  })
})

// ── Round 3: one table per question type, every sentence from the re-review ──

const CANCEL_Q = { yes: /\bcancel\b/, no: /\b(?:keep|leave)\b|\bnever ?mind\b/, unclear: /\bno (?:problem|worries)\b|\b(?:that'?s|it'?s|that is|it is) fine\b/ }

describe('table: yes/no (CONFIRM_SUMMARY, address, phone)', () => {
  it.each([
    ['yes please', 'yes'], ['yep that works', 'yes'], ['go ahead and book it', 'yes'], ['alright', 'yes'], ['ok thanks', 'yes'],
    ['do it', 'yes'], ["I'm sure", 'yes'], ['yes please book', 'yes'], ['yes, book my appointment', 'yes'],
    ['yes but change the time', 'correction'], ['yes, no wait', 'correction'],
    ['no thanks', 'no'], ['nope', 'no'],
    ["I don't think so", null], ['sure?', null], ['is that ok', null], ['is that ok?', null], ['is my appointment confirmed', null],
    ["I'm fine", null], ["I'm fine, thanks", null], ["I'm ok", null], ['im okay thanks', null], ['I am alright', null], ["I'm good", null],
  ])('%s -> %s', (text, want) => expect(parseYesNo(text as string)).toBe(want))
})

describe('table: yes/no on CONFIRM_CANCEL', () => {
  it.each([
    ['yes cancel it', 'yes'], ['I want to cancel', 'yes'], ['I would like to cancel', 'yes'],
    ["please don't cancel", 'no'], ['keep it', 'no'], ["I'll keep it", 'no'],
    ['no worries', null], ["it's fine", null], ["I'm fine", null],
  ])('%s -> %s', (text, want) => expect(parseYesNo(text as string, CANCEL_Q)).toBe(want))
})

describe('table: time (slots 10:00 / 14:00)', () => {
  const slots = ['10:00', '14:00']
  it.each([
    ['2', '14:00'], ['2pm', '14:00'], ['the second one', '14:00'],
    ['10 or 2', null], ['not 2pm', null], ['at 2, not 10', null], ['cant do 2pm', null], ['cannot do 2pm', null],
    ['dont want 2pm', null], ['2pm doesnt work', null], ['wont work at 2', null], ['the first one at 2pm', null],
    ['last one, 10am', null], ['first or last', null],
  ])('%s -> %s', (text, want) => expect(parseTime(text as string, slots)).toBe(want))
})

describe('table: dates (today Monday 2026-12-07)', () => {
  it.each([
    ['friday', '2026-12-11'], ['next friday', '2026-12-11'], ['the 14th', '2026-12-14'],
    ['not friday', null], ['cant do friday', null], ['cannot do friday', null], ['friday wont work', null], ['I sat down', null],
  ])('%s -> %s', (text, want) => expect(parseDate(text as string, T)).toBe(want))
})

describe('table: add-on declines', () => {
  it.each([
    ['no extras', true], ['none', true], ['no fridge, just the oven', false], ['no, add all of those', false], ['nah add those', false],
  ])('%s -> %s', (text, want) => expect(parseDecline(text as string)).toBe(want))
})
