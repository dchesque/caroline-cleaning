import {
  parseYesNo, parseDate, mentionedWeekday, validDate, parseTime, parseIndex,
  parseServiceType, parseClockTime, normalizeClock, dateProblem, parseDecline, timeIsUnclear, isNegated,
  parseConfirmation, type ConfirmationKind,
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

describe('parseServiceType', () => {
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
  // A weekday next to a month, "month", "year" or a position word is not next week's weekday: the model reads it
  it.each([
    'the first monday of january', 'monday next month', 'a monday in january', 'last monday of the month',
    'the second friday', 'friday next year', 'last friday',
  ])('%s -> null', text => expect(parseDate(text, T)).toBeNull())
  it.each([
    ['next monday', '2026-12-14'], ['this friday', '2026-12-11'], ['on monday', '2026-12-14'], ['monday the 14th', '2026-12-14'],
    ['monday please', '2026-12-14'], ['how about friday', '2026-12-11'],
  ])('%s is still %s', (text, want) => expect(parseDate(text, T)).toBe(want))
  it('weekday abbreviations', () => {
    for (const [s, d] of [['mon', 1], ['tue', 2], ['tues', 2], ['wed', 3], ['thu', 4], ['thur', 4], ['thurs', 4], ['fri', 5], ['sat', 6], ['sun', 0]] as const) {
      expect(mentionedWeekday(s)).toBe(d)
    }
  })
  it('dateProblem says why', () => {
    expect(dateProblem('2026-12-07', T, 'today')).toBe('today')
    expect(dateProblem('2026-12-01', T, '')).toBe('past')
    expect(dateProblem('2026-12-13', T, '')).toBe('closed') // a Sunday, when the settings name no closed day
    expect(dateProblem('2026-12-12', T, '', [0, 6])).toBe('closed') // a Saturday the company does not work
    expect(dateProblem('2026-12-13', T, '', [6])).toBeNull() // Sunday open in the settings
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
    const cancel = { yes: /\bcancel\b/, no: /\b(?:keep|leave)\b|\bnever ?mind\b/ }
    for (const s of ['I want to cancel', 'cancel my appointment']) expect(parseYesNo(s, cancel)).toBe('yes')
    for (const s of ["I'll keep it", 'I want to keep it']) expect(parseYesNo(s, cancel)).toBe('no')
    for (const s of ['no worries', 'no problem', "that's fine", "it's fine"]) expect(parseConfirmation(s, 'cancel')).toBeNull()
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

const CANCEL_Q = { yes: /\bcancel\b/, no: /\b(?:keep|leave)\b|\bnever ?mind\b/ }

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
    ["I'm fine", null],
  ])('%s -> %s', (text, want) => expect(parseYesNo(text as string, CANCEL_Q)).toBe(want))
  it.each(['no worries', "it's fine"])('%s -> null', s => expect(parseConfirmation(s, 'cancel')).toBeNull())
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

// ── Round 4: the three WRITING confirmations accept only a closed list of yes answers ──

type Want = 'yes' | 'no' | 'correction' | 'not yes'
const check = (kind: ConfirmationKind) => (text: string, want: Want) => {
  const got = parseConfirmation(text, kind)
  if (want === 'not yes') expect(got).not.toBe('yes')
  else expect(got).toBe(want)
}
const rows = (want: Want, list: string[]): [string, Want][] => list.map(s => [s, want])

const BOOK_YES = [
  'yes', 'Yes!', 'yes please', 'yep', 'ok', 'okay thanks', 'sure', 'alright', 'sounds good', 'that works', 'perfect',
  'book it', 'yes book it', 'yes please book it', 'go ahead and book it', 'yes, book my appointment', 'do it', "yes I'm sure", '👍', 'sim',
]
const CANCEL_YES = [
  'yes', 'yes cancel it', 'cancel', 'cancel it please', 'I want to cancel', 'I would like to cancel',
  'please cancel my appointment', 'go ahead', 'ok', 'sim',
]
const RESCHEDULE_YES = ['yes', 'yes move it', 'ok', 'reschedule it please', 'go ahead', 'reschedule', 'move it', 'change it', 'sim']
// Natural sentences added as whole entries: "I am sure" on all three, "please go ahead and <verb> it" on its own kind only
const SURE = ['i am sure', 'I am sure', 'yes i am sure', 'Yes, I am sure.', 'I am sure, thanks']
const GO_AHEAD_BOOK = ['please go ahead and book it', 'yes please go ahead and book it', 'Please go ahead and book it, thanks!']
const GO_AHEAD_CANCEL = ['please go ahead and cancel it', 'Please go ahead and cancel it.']
// What stands next to them is still not a yes, on any of the three
const NOT_SURE = [
  'i am', 'i am not sure', 'i am sure?', 'am i sure', 'are you sure', 'i am sure it is wrong', 'i am sure but change the time',
  'i am ok', 'i am fine', 'i am good', 'yes i am', 'i am sure not', 'not sure', 'i am pretty sure', 'sure i am',
]
const NOT_GO_AHEAD = [
  'please go ahead and', 'go ahead and', 'please go ahead and book', 'please go ahead and book it for tuesday',
  'please go ahead and book it?', 'please do not go ahead and book it', 'please go ahead and book the other one',
  'please go ahead and cancel', 'please go ahead and cancel the other one', 'please go ahead and cancel it?',
  'please go ahead and move it', 'please go ahead and reschedule it', 'please go ahead and change it',
]

describe('table: CONFIRM_SUMMARY (book)', () => {
  it.each([
    ...rows('yes', [...BOOK_YES, ...SURE, ...GO_AHEAD_BOOK]),
    ...rows('not yes', [...NOT_SURE, ...NOT_GO_AHEAD, ...GO_AHEAD_CANCEL]),
    ...rows('not yes', [
      "I'm fine", 'im fine thanks', 'I am ok', 'i’m alright', "I'm good", 'fine by me', 'is that ok', 'so is it confirmed',
      'so is my appointment confirmed', 'and is that ok', 'ok is that ok', 'do i confirm', 'do you confirm', 'so do i go ahead',
      'can you book it', 'will do', 'sure?', 'yes?', 'maybe', 'ok i would like to cancel instead', 'yes, no wait', 'ok no',
      'how much is it', 'book it for tuesday instead', 'yes 👎', 'yes book', 'please', 'thanks', '',
    ]),
    ['yes but change the time', 'correction'], ['no thanks', 'no'], ['nope', 'no'],
  ] as [string, Want][])('%s -> %s', check('book'))
})

describe('table: CONFIRM_CANCEL (cancel)', () => {
  it.each([
    ...rows('yes', [...CANCEL_YES, ...SURE, ...GO_AHEAD_CANCEL]),
    ...rows('not yes', [...NOT_SURE, ...NOT_GO_AHEAD, ...GO_AHEAD_BOOK]),
    ...rows('not yes', [
      'ok i would like to book my cleaning', 'ok would you book my appointment', 'yes book', 'ok book', 'book it', "it's ok",
      "that's ok", 'thats okay', "that's alright", 'all good', "it's all good", 'no worries', "it's fine", "I'm fine",
      'yes keep it', 'no cancel it', 'is it cancelled', 'do i cancel', 'cancel?', 'move it',
    ]),
    ...rows('no', ['please dont cancel', 'don’t cancel', 'keep it', "I'll keep it", 'nevermind keep it']),
  ] as [string, Want][])('%s -> %s', check('cancel'))
})

describe('table: CONFIRM_RESCHEDULE (reschedule)', () => {
  it.each([
    ...rows('yes', [...RESCHEDULE_YES, ...SURE]),
    ...rows('not yes', [...NOT_SURE, ...NOT_GO_AHEAD, ...GO_AHEAD_BOOK, ...GO_AHEAD_CANCEL]),
    ...rows('not yes', ["that's fine", "it's ok", 'book it', 'ok i would like to book my cleaning', 'cancel it', 'yes cancel it']),
    ...rows('no', ['no keep the old one', 'no']),
  ] as [string, Want][])('%s -> %s', check('reschedule'))
})

describe('reassurance is never an answer on a writing confirmation', () => {
  const said = ['no worries', 'no problem', 'thats fine', 'its fine', 'its ok', 'thats ok', 'all good', 'im fine', 'im ok', 'im good',
    "that's fine", "it's fine", "it's ok", "that's ok", "I'm fine", "I'm ok", "I'm good",
    'it is ok', 'it is okay', 'it is alright', 'it is all right', 'It is OK.', 'it is ok thanks', 'yes it is ok',
    'it is', 'yes it is', 'it is fine', 'that is ok', 'that is fine', 'its okay thanks', "it's alright, thank you"]
  it.each(said)('%s -> null on all three', s => {
    for (const kind of ['book', 'cancel', 'reschedule'] as const) expect(parseConfirmation(s, kind)).toBeNull()
  })
})

// The ruling's lists, copied by hand: every entry is a yes for its kind and for no other kind
const INTERJ = [
  'yes', 'yeah', 'yep', 'yup', 'ya', 'y', 'ok', 'okay', 'k', 'sure', 'alright', 'all right', 'absolutely', 'definitely', 'of course',
  'correct', 'right', 'exactly', 'perfect', 'great', 'sounds good', 'looks good', 'that works', 'works for me', "that's right",
  "that's correct", 'yea', 'sounds great', 'looks great', 'that is correct', 'thats correct', 'that works for me', 'please go ahead', 'confirmed', 'confirm', 'i confirm', 'go ahead', 'go for it', 'do it', 'please do',
  "let's do it", "i'm sure", "yes i'm sure", 'i am sure', 'yes i am sure', 'sim',
]
const PHRASE: Record<ConfirmationKind, string[]> = {
  book: ['book it', 'book that', 'book me', 'book me in', 'book my appointment', 'book the appointment', 'book my cleaning',
    'book the cleaning', 'go ahead and book it', 'go ahead and book', 'please book it', 'lock it in', 'schedule it', 'set it up', "let's book it",
    'please go ahead and book it', 'yes please go ahead and book it'],
  cancel: ['cancel', 'cancel it', 'cancel that', 'cancel my appointment', 'cancel the appointment', 'cancel my visit', 'cancel my cleaning',
    'i want to cancel', 'i want to cancel it', 'i would like to cancel', 'i would like to cancel it', "i'd like to cancel",
    "i'd like to cancel it", 'i need to cancel', 'i need to cancel it', 'please cancel', 'please cancel it', 'go ahead and cancel',
    'go ahead and cancel it', 'please go ahead and cancel it'],
  reschedule: ['move it', 'change it', 'reschedule', 'reschedule it', 'i want to reschedule', 'i would like to reschedule',
    "i'd like to reschedule", "let's reschedule", "let's move it", 'go ahead and move it', 'go ahead and reschedule'],
}
const POLITE = ['please', 'thanks', 'thank you', 'thx', 'ty', 'carol']
const KINDS = ['book', 'cancel', 'reschedule'] as const

describe('the closed grammar: INTERJ* [PHRASE(kind)] POLITE*', () => {
  it.each(KINDS)('%s: every interjection and every phrase of the kind is a yes', kind => {
    for (const s of [...INTERJ, ...PHRASE[kind]]) expect([s, parseConfirmation(s, kind)]).toEqual([s, 'yes'])
    for (const s of PHRASE[kind]) expect([s, parseConfirmation(`Yes, ok ${s}, thank you Carol!`, kind)]).toEqual([s, 'yes'])
  })
  it.each(KINDS)('%s: the phrases of the other kinds are not a yes', kind => {
    for (const other of KINDS.filter(k => k !== kind)) {
      for (const s of PHRASE[other]) {
        expect([s, parseConfirmation(s, kind)]).not.toEqual([s, 'yes'])
        expect([s, parseConfirmation(`yes ${s}`, kind)]).not.toEqual([s, 'yes'])
      }
    }
  })
  it('polite words alone, a wrong order and a question are not a yes', () => {
    for (const kind of KINDS) {
      for (const s of [...POLITE, 'please thanks', 'thanks yes', 'please yes', 'yes?', 'ok, yes?', 'book it yes', 'cancel it ok', '😊', '👎', 'ok 👎']) {
        expect([s, parseConfirmation(s, kind)]).not.toEqual([s, 'yes'])
      }
      for (const s of ['👍', '👌', '✅', 'yes 😊', 'ok 👍', 'YES!!', ' Ok. ', 'yes, please.', 'yes yes yes', 'ok sure thanks carol']) {
        expect([s, parseConfirmation(s, kind)]).toEqual([s, 'yes'])
      }
    }
  })
})

describe('property: one ordinary word next to a yes is not a yes', () => {
  const WORDS = [
    'so', 'and', 'but', 'now', 'is', 'do', 'would', 'i', 'my', 'it', 'that', 'not', 'no', 'never', 'wait', 'maybe', 'if', 'when',
    'what', 'why', 'how', 'can', 'could', 'will', 'should', 'book', 'cancel', 'keep', 'move', 'change', 'tomorrow', 'friday',
    '2pm', 'price', 'fine', 'good', 'well', 'actually', 'instead', 'later', 'appointment',
  ]
  // The only combinations that are themselves sentences of the grammar (read one by one)
  const STILL_YES: Record<ConfirmationKind, string[]> = {
    book: ['yes please do'],
    cancel: ['yes cancel', 'ok cancel', 'go ahead cancel', 'sim cancel', 'cancel it', 'cancel that', 'I want to cancel it', 'I would like to cancel it'],
    reschedule: ['reschedule it'],
  }
  const YES = { book: BOOK_YES, cancel: CANCEL_YES, reschedule: RESCHEDULE_YES }
  it.each(KINDS)('%s', kind => {
    const falseYes: string[] = []
    const missing = new Set(STILL_YES[kind])
    for (const s of YES[kind]) {
      for (const w of WORDS) {
        for (const text of [`${w} ${s}`, `${s} ${w}`]) {
          const yes = parseConfirmation(text, kind) === 'yes'
          if (yes && !STILL_YES[kind].includes(text)) falseYes.push(text)
          if (yes) missing.delete(text)
        }
      }
    }
    expect(falseYes).toEqual([])
    expect([...missing]).toEqual([])
  })
})

describe('round 4: add-on declines', () => {
  it.each([
    'none of those', 'none of these', 'skip those', 'skip this', 'no all set', 'nope all set', 'no thats all', 'nope thats all',
    'no thanks all good', 'pass on those', "no that's all", 'no add-ons',
  ])('%s declines', s => expect(parseDecline(s)).toBe(true))
  it.each(['no, add all of those', 'nah add those', 'no fridge, just the oven', 'no all of those', 'all of those'])(
    '%s does not', s => expect(parseDecline(s)).toBe(false))
})

describe('round 4: negation with any apostrophe, more negators', () => {
  const slots = ['10:00', '14:00']
  it.each(['can´t do 2pm', 'can`t do 2pm', 'havent got 2pm free', 'aint free at 2pm', 'hasnt got 2pm', 'werent free at 2pm', 'hadnt 2pm'])(
    '%s -> no time', s => {
      expect(isNegated(s)).toBe(true)
      expect(parseTime(s, slots)).toBeNull()
    })
  it.each(['can`t do friday', 'can´t do friday', 'havent got friday free', 'aint free friday'])('%s -> no date', s => {
    expect(isNegated(s)).toBe(true)
    expect(parseDate(s, T)).toBeNull()
  })
  it.each(['the first one 2', 'first, 2', 'last one 10'])('%s: a position word and a number -> unclear', s => {
    expect(timeIsUnclear(s)).toBe(true)
    expect(parseTime(s, slots)).toBeNull()
  })
  it('an ordinal written with a digit is still a position', () => expect(parseTime('the 2nd one', slots)).toBe('14:00'))
})

// ── Round 5: "it is ok" and symbols that carry a meaning ──

describe('round 5: a reassurance frame in front of an interjection is never a yes', () => {
  const FRAMES = ['it is', 'its', "it's", 'that is', 'thats', "that's", 'im', "i'm", 'i am', 'all', 'yes it is', 'yes its', "yes it's", 'is it', 'is that']
  // The only frame + interjection pairs that are entries of the list themselves
  const SAFE = ["that's right", 'thats right', "that's correct", 'thats correct', 'that is correct', 'im sure', "i'm sure", 'i am sure', 'all right']
  it.each(KINDS)('%s', kind => {
    const falseYes: string[] = []
    const missing = new Set(SAFE)
    for (const f of FRAMES) {
      for (const i of INTERJ) {
        const text = `${f} ${i}`
        for (const tail of ['', ' thanks', ', thank you Carol.', ' please']) {
          const yes = parseConfirmation(text + tail, kind) === 'yes'
          if (yes && !SAFE.includes(text)) falseYes.push(text + tail)
          if (yes) missing.delete(text)
        }
      }
    }
    expect(falseYes).toEqual([])
    expect([...missing]).toEqual([])
  })
})

describe('round 5: symbols', () => {
  const each = (list: string[], want: 'yes' | 'not yes') => it.each(list)(`%s -> ${want} on all three`, s => {
    for (const kind of KINDS) check(kind)(s, want)
  })
  describe('a thumbs-up is the word yes, wherever it stands', () =>
    each(['👍', '👌', '✅', '👍🏽', '👍 thanks', 'thanks 👍', 'ok 👍', 'yes ✅', '👍👍', 'sounds good 👌'], 'yes'))
  describe('friendly symbols and smileys are ignored', () =>
    each(['yes 😊', 'ok 🙂', 'yes 😀', 'sure 😃', 'yes 😄', 'ok 😁', 'yes 🙏', 'yes 🙏🏽', 'ok ❤️', 'ok ❤', 'yes :)', 'ok :-)', 'sure ;)', 'yes please :) 😊'], 'yes'))
  describe('any other symbol blocks the yes', () =>
    each(['yes❓', 'ok ❔', 'yes ⁉️', 'yes ⁉', 'yes ‼', 'yes ‼️', 'yes 🙅', 'yes 🙅‍♀️', 'ok 🚫', 'yes ⛔', 'yes 🛑', 'yes ✋', 'yes 👎', 'ok ❌',
      'yes 🤔', 'ok 😡', 'yes 🎉', '👍❓', '👍 👎', 'yes :(', 'yes :-(', 'yes (', 'yes )', '😊', ':)', '🙏', 'thanks 😊', 'not 👍', 'no 👍'], 'not yes'))
  it('with the phrase of the kind', () => {
    for (const s of ['cancel it❓', 'cancel it ⁉', 'cancel it 🚫']) check('cancel')(s, 'not yes')
    for (const s of ['book it ⁉', 'book it❓', 'book it ✋']) check('book')(s, 'not yes')
    for (const s of ['move it ❔', 'reschedule 🛑']) check('reschedule')(s, 'not yes')
    check('cancel')('cancel it 👍', 'yes'); check('book')('book it 👍 thanks', 'yes'); check('reschedule')('move it 😊', 'yes')
    check('cancel')('keep it 👍', 'not yes'); check('book')('cancel 👍', 'not yes')
  })
})
