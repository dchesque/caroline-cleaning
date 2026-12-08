// lib/ai/state-machine/parsers.ts
// Deterministic readers for what the customer types. Pure: "today" is an argument, nothing reads the clock.
// `null` means "not understood": the caller asks again, it never guesses.

export const SERVICE_TYPES = [
  'regular', 'deep', 'move_in_out', 'post_construction', 'office', 'visit',
] as const
export type ServiceType = (typeof SERVICE_TYPES)[number]

export const MAX_DAYS_AHEAD = 90

const norm = (text: string): string =>
  (text ?? '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/[‘’´`]/g, "'")
    .trim()

const words = (t: string): string[] => t.match(/[a-z0-9']+/g) ?? []

// ═══ YES / NO / CORRECTION ═══
// A yes is only a yes when the WHOLE message is a yes: once the yes-words are taken out, only filler may remain.

const MAX_ANSWER_LENGTH = 100

const CORRECTION = [
  /\b(change|changing|wrong|incorrect|mistake|instead|different|switch)\b/,
  /\bmake it\b/,
  /\bactually\b/,
  /\b(no|yes|yeah|ok|okay),? wait\b/,
  /\bhold on\b/,
  /\b(?:not|\w+n't) (?:the )?(?:right|correct)\b(?! now)/,
]
const YES_WORDS = new Set([
  'yes', 'y', 'yeah', 'yep', 'yup', 'yea', 'ya', 'sure', 'ok', 'okay', 'k', 'correct',
  'absolutely', 'definitely', 'sim', 'confirm', 'confirmed', 'perfect', 'fine', 'alright',
])
// Agreements: a negator next to one of these says nothing clear ("no, that's right")
const ASSENT_PHRASES = [
  'sounds good', 'sounds great', 'that works', 'works for me', 'of course', "that's right", 'thats right',
  'looks good', 'all good', "that's correct", 'thats correct', 'that is correct', 'no problem', 'no worries',
]
// Actions: a negator before one of these is a clear no ("don't book it")
const ACTION_PHRASES = ['book it', 'go ahead', 'please do', 'do it']
const NEGATORS = new Set([
  'no', 'n', 'nope', 'nah', 'nao', 'not', 'never', 'cannot', 'cancel',
  'cant', 'dont', 'doesnt', 'didnt', 'wont', 'isnt', 'arent', 'wasnt', 'wouldnt', 'couldnt', 'shouldnt',
])
const isNegator = (w: string): boolean => NEGATORS.has(w) || /^\w+n't$/.test(w)
const FILLER = new Set([
  'please', 'pls', 'thanks', 'thank', 'thx', 'you', 'that', 'works', 'work', 'for', 'me', 'it', 'is', 'its',
  "it's", 'thats', "that's", 'great', 'sounds', 'good', 'i', 'am', 'the', 'a', 'so', 'much', 'mind', 'right',
  'then', 'now', 'too', 'this', 'my', 'appointment', 'visit', 'cleaning', 'booking', 'want', 'to', "i'm", "i'll",
  "i'd", 'like', 'do', 'sir', 'thing', 'everything', 'looks', 'and', 'would', 'book',
])
// "is that ok", "can you book it": a question typed without "?" is not an answer
const QUESTION_WORDS = new Set([
  'is', 'are', 'am', 'does', 'did', 'can', 'could', 'will', 'would', 'should', 'shall',
  'what', 'when', 'where', 'why', 'how', 'who', 'which',
])
// "I'm fine", "I am ok, thanks": being fine is not saying yes
const IM_FINE = /\b(?:i'm|im|i am)\s+(?:\S+\s+){0,2}?(?:fine|ok|okay|alright|good)\b/
const YES_EMOJI = ['👍', '👌', '✅']
const NO_EMOJI = ['👎', '❌']

/** What the question itself makes a yes or a no ("cancel it" answers "cancel your visit?" with yes). */
export interface Polarity {
  yes?: RegExp
  no?: RegExp
}

const NEGATION = String.raw`(\b(?:don't|dont|do not|not|never|cannot|can't|won't)\s+(?:please\s+)?)?`

/** Replace each cue by a plain yes/no; a negator right before it flips it ("don't cancel" -> no). Cues use no capture groups. */
function applyPolarity(t: string, pol: Polarity): string {
  const swap = (re: RegExp | undefined, plain: string, flipped: string) => {
    if (!re) return
    t = t.replace(new RegExp(`${NEGATION}(?:${re.source})`, 'g'), (_m: string, negated?: string) => ` ${negated ? flipped : plain} `)
  }
  swap(pol.yes, 'yes', 'no')
  swap(pol.no, 'no', 'yes')
  return t
}

export function parseYesNo(text: string, polarity?: Polarity): 'yes' | 'no' | 'correction' | null {
  let t = norm(text)
  if (!t || t.length > MAX_ANSWER_LENGTH) return null
  for (const e of YES_EMOJI) t = t.split(e).join(' yes ')
  for (const e of NO_EMOJI) t = t.split(e).join(' no ')
  if (IM_FINE.test(t) || QUESTION_WORDS.has(words(t)[0] ?? '')) return null
  if (polarity) t = applyPolarity(t, polarity)
  if (CORRECTION.some(r => r.test(t))) return 'correction'

  const question = t.includes('?')
  t = t.replace(/\bdo not\b/g, "don't").replace(/[^a-z0-9'\s]/g, ' ')
  for (const p of ASSENT_PHRASES) t = t.replace(new RegExp(String.raw`\b${p}\b`, 'g'), ' yesphrase ')
  for (const p of ACTION_PHRASES) t = t.replace(new RegExp(String.raw`\b${p}\b`, 'g'), ' actionphrase ')
  const w = words(t)

  // "no, 3pm" / "no, tuesday" / "no, it's 704-555-9999": a no that carries the right value
  if (w.some(isNegator) && (/\d/.test(t) || weekdaysIn(t).length > 0)) return 'correction'
  // A question is not an answer ("yes?", "ok?")
  if (question) return null

  let yes = 0, assent = 0, action = 0, neg = 0
  for (const x of w) {
    if (isNegator(x)) neg++
    else if (YES_WORDS.has(x)) yes++
    else if (x === 'yesphrase') assent++
    else if (x === 'actionphrase') action++
    else if (!FILLER.has(x)) return null
  }
  if (neg && (yes || assent)) return null // "yes cancel", "no, that's right": it contradicts itself
  if (yes || assent || action) return neg ? 'no' : 'yes'
  return neg ? 'no' : null
}

// ═══ WRITING CONFIRMATIONS: book / cancel / reschedule ═══
// A "yes" here writes to the database, so it is a closed grammar, not a word filter:
//   INTERJ*  [PHRASE(kind)]  POLITE*      (at least one INTERJ or the PHRASE)
// Whatever is not a sentence of it is never a yes. Do not add free filler words: add a whole phrase.
// No entry may be the start of a reassurance: "it is" + "ok" was "it's ok" spelled out, and it cancelled a visit.

export type ConfirmationKind = 'book' | 'cancel' | 'reschedule'

const CONFIRM_INTERJ = [
  'yes', 'yeah', 'yea', 'yep', 'yup', 'ya', 'y', 'ok', 'okay', 'k', 'sure', 'alright', 'all right', 'absolutely', 'definitely',
  'of course', 'correct', 'right', 'exactly', 'perfect', 'great', 'sounds good', 'sounds great', 'looks good', 'looks great',
  'that works', 'that works for me', 'works for me', 'thats right', 'thats correct', 'that is correct', 'confirmed', 'confirm',
  'i confirm', 'go ahead', 'please go ahead', 'go for it', 'do it', 'please do', 'lets do it', 'im sure', 'yes im sure',
  'i am sure', 'yes i am sure', 'sim',
]
const CONFIRM_PHRASE: Record<ConfirmationKind, string[]> = {
  book: [
    'book it', 'book that', 'book me', 'book me in', 'book my appointment', 'book the appointment', 'book my cleaning',
    'book the cleaning', 'go ahead and book it', 'go ahead and book', 'please book it', 'lock it in', 'schedule it', 'set it up',
    'lets book it', 'please go ahead and book it', 'yes please go ahead and book it',
  ],
  cancel: [
    'cancel', 'cancel it', 'cancel that', 'cancel my appointment', 'cancel the appointment', 'cancel my visit', 'cancel my cleaning',
    'i want to cancel', 'i want to cancel it', 'i would like to cancel', 'i would like to cancel it', 'id like to cancel',
    'id like to cancel it', 'i need to cancel', 'i need to cancel it', 'please cancel', 'please cancel it',
    'please cancel my appointment', 'go ahead and cancel', 'go ahead and cancel it', 'please go ahead and cancel it',
  ],
  reschedule: [
    'move it', 'change it', 'reschedule', 'reschedule it', 'i want to reschedule', 'i would like to reschedule',
    'id like to reschedule', 'lets reschedule', 'lets move it', 'go ahead and move it', 'go ahead and reschedule',
  ],
}
const CONFIRM_POLITE = ['please', 'thanks', 'thank you', 'thx', 'ty', 'carol']

const unit = (list: string[]): string => `(?:(?:${list.join('|')}) )`
const confirmGrammar = (kind: ConfirmationKind): RegExp =>
  new RegExp(`^(?!${unit(CONFIRM_POLITE)}*$)${unit(CONFIRM_INTERJ)}*${unit(CONFIRM_PHRASE[kind])}?${unit(CONFIRM_POLITE)}*$`)
const CONFIRM_YES: Record<ConfirmationKind, RegExp> = {
  book: confirmGrammar('book'), cancel: confirmGrammar('cancel'), reschedule: confirmGrammar('reschedule'),
}
// Symbols follow the same closed-list rule as words. These say nothing and are dropped (with skin tones and
// the variation selector), and so are the smileys :) :-) ;) ...
const IGNORED_SYMBOLS = /[😊🙂😀😃😄😁🙏❤\uFE0F\u{1F3FB}-\u{1F3FF}]|[:;]-?\)/gu
// ... while any OTHER pictograph (❓ ⁉ 🚫 ✋ 👎 ...) means the answer is not a yes.
// Built from a string: the TS target is older than \p{...}
const PICTOGRAPH = new RegExp(String.raw`\p{Extended_Pictographic}`, 'u')

// What still reads as a NO on these questions (a no writes nothing)
const KEEP = /\b(?:keep|leave)\b(?: the (?:old|same|original|current) (?:one|time|date))?|\bnever ?mind\b/
const CONFIRM_POLARITY: Record<ConfirmationKind, Polarity | undefined> = {
  book: undefined,
  cancel: { yes: /\bcancel\b/, no: KEEP },
  reschedule: { yes: /\b(?:change|reschedule|move)\b/, no: KEEP },
}

/**
 * The answer to "shall I book / cancel / move it?". Yes ONLY for a sentence of the closed grammar above;
 * no and correction are read as everywhere else; the rest is null (ask again). Never the model.
 */
export function parseConfirmation(text: string, kind: ConfirmationKind): 'yes' | 'no' | 'correction' | null {
  const raw = norm(text)
  // A question is never a yes
  if (raw && raw.length <= MAX_ANSWER_LENGTH && !raw.includes('?')) {
    // 👍 👌 ✅ are the word "yes", said first wherever they stand ("thanks 👍" = "yes thanks")
    const thumbs = YES_EMOJI.some(e => raw.includes(e))
    const said = YES_EMOJI.reduce((s, e) => s.split(e).join(' '), raw).replace(IGNORED_SYMBOLS, ' ')
    const t = `${thumbs ? 'yes ' : ''}${said}`.replace(/'/g, '').replace(/[,.!;:\s]+/g, ' ').trim()
    if (!PICTOGRAPH.test(said) && CONFIRM_YES[kind].test(`${t} `)) return 'yes'
  }
  const other = parseYesNo(text, CONFIRM_POLARITY[kind])
  return other === 'yes' ? null : other // "I'm fine", "it's ok", "so is it confirmed": not in the grammar, so not a yes
}

const DECLINE_LEAD = new Set(['no', 'nope', 'nah', 'none', 'nothing', 'skip', 'pass'])
// No "add" and no bare "all": "no, add all of those" is a request
const DECLINE_TAIL = new Set([
  'thanks', 'thank', 'you', 'thx', 'please', 'extras', 'extra', 'addons', 'else', 'that', 'it',
  'for', 'now', 'needed', 'more', 'anything', 'today', "i'm", 'im', 'good', 'set', 'fine', 'thats', "that's",
  'the', 'a', 'any', 'of', 'on', 'those', 'these', 'this',
])

/** "no", "no extras", "none, thanks", "skip that", "no I'm good": a refusal and nothing else. "no fridge, just the oven" is not. */
export function parseDecline(text: string): boolean {
  if (parseYesNo(text) === 'no') return true
  const w = words(norm(text).replace(/\badd[- ]?ons?\b/g, 'addons').replace(/\ball (?:set|good)\b|\bthat'?s all\b/g, 'fine'))
  return w.length > 0 && DECLINE_LEAD.has(w[0]) && w.slice(1).every(x => DECLINE_TAIL.has(x))
}

// ═══ DATES ═══

const WEEKDAY_NAMES: Record<string, number> = {
  sunday: 0, monday: 1, tuesday: 2, wednesday: 3, thursday: 4, friday: 5, saturday: 6,
  mon: 1, tue: 2, tues: 2, wed: 3, thu: 4, thur: 4, thurs: 4, fri: 5, sat: 6, sun: 0,
}
const MONTH_NAMES: Record<string, number> = {
  january: 1, jan: 1, february: 2, feb: 2, march: 3, mar: 3, april: 4, apr: 4, may: 5,
  june: 6, jun: 6, july: 7, jul: 7, august: 8, aug: 8, september: 9, sept: 9, sep: 9,
  october: 10, oct: 10, november: 11, nov: 11, december: 12, dec: 12,
}
const MONTH_RE = Object.keys(MONTH_NAMES).sort((a, b) => b.length - a.length).join('|')

const pad = (n: number): string => String(n).padStart(2, '0')
const iso = (y: number, m: number, d: number): string => `${y}-${pad(m)}-${pad(d)}`

function realDate(y: number, m: number, d: number): boolean {
  const dt = new Date(Date.UTC(y, m - 1, d))
  return dt.getUTCFullYear() === y && dt.getUTCMonth() === m - 1 && dt.getUTCDate() === d
}
export const weekdayOf = (s: string): number => {
  const [y, m, d] = s.split('-').map(Number)
  return new Date(Date.UTC(y, m - 1, d)).getUTCDay()
}
function addDays(s: string, n: number): string {
  const [y, m, d] = s.split('-').map(Number)
  const dt = new Date(Date.UTC(y, m - 1, d + n))
  return iso(dt.getUTCFullYear(), dt.getUTCMonth() + 1, dt.getUTCDate())
}

/** Weekdays named in the text, in order, without repeats. */
function weekdaysIn(text: string): number[] {
  const out: number[] = []
  const ws = words(norm(text))
  ws.forEach((w, i) => {
    const d = WEEKDAY_NAMES[w]
    if (d === undefined || out.includes(d)) return
    // "sat" / "sun" are everyday words: only as the whole message or after on/this/next
    if ((w === 'sat' || w === 'sun') && ws.length > 1 && !['on', 'this', 'next'].includes(ws[i - 1])) return
    out.push(d)
  })
  return out
}

/** "not friday", "can't do 2pm", "anything but 2": a cue under a negation says what the customer does NOT want. */
const NEGATED_WORDS = /\b(?:not|no longer|never|but|except|besides|rather|none|other than)\b|\w+n't\b/
const NEGATED_NO_APOSTROPHE = /\b(?:cannot|cant|dont|doesnt|didnt|wont|isnt|arent|wasnt|wouldnt|couldnt|shouldnt|havent|hasnt|hadnt|werent|aint)\b/
/** Shared by dates and times; apostrophes (straight, curly, acute, backtick) do not matter: "cant", "can't", "can’t", "can´t". */
export function isNegated(text: string): boolean {
  const t = norm(text)
  return NEGATED_WORDS.test(t) || NEGATED_NO_APOSTROPHE.test(t.replace(/'/g, ''))
}


/** First weekday named in the text (0 = Sunday), or null. */
export function mentionedWeekday(text: string): number | null {
  return weekdaysIn(text)[0] ?? null
}

/** Month/day with no year: this year, or next year when it has already passed. */
function monthDay(m: number, d: number, today: string): string | null {
  const year = Number(today.slice(0, 4))
  if (!realDate(year, m, d)) return null
  const here = iso(year, m, d)
  if (here >= today) return here
  return realDate(year + 1, m, d) ? iso(year + 1, m, d) : null
}

const WEEKDAY_QUALIFIER = new RegExp(String.raw`\b(?:${MONTH_RE}|months?|years?|first|second|third|fourth|fifth|last)\b`)

/**
 * A date only when the WHOLE message supports it: one cue (a date, a relative day, or a weekday,
 * optionally with a day of the month). Two cues, "week", "after", a leftover number: null.
 */
export function parseDate(text: string, today: string): string | null {
  let t = norm(text)
  if (!t || isNegated(t)) return null
  // The time of day is read by parseTime; it is not part of the date
  t = t
    .replace(/\b\d{1,2}(?::\d{2})?\s*[ap]\.?m\b/g, ' ')
    .replace(/\bat\s+\d{1,2}(?::\d{2})?\b/g, ' ')
    .replace(/\b\d{1,2}:\d{2}\b/g, ' ')
  const offsets: number[] = []
  t = t.replace(/\bday after tomorrow\b/, () => { offsets.push(2); return ' ' })
  if (/\b(after|from|following|weeks?|before|ago|or|and|but|except)\b/.test(t)) return null

  let rest = t
  const take = (re: RegExp): RegExpMatchArray | null => {
    const m = rest.match(re)
    if (m) rest = rest.replace(m[0], ' ')
    return m
  }
  if (take(/\btoday\b/)) offsets.push(0)
  if (take(/\b(tomorrow|tmrw|tomorow)\b/)) offsets.push(1)

  let explicit: string | null = null
  let bad = false
  const set = (v: string | null) => { if (v) explicit = v; else bad = true }
  let m = take(/\b(\d{4})-(\d{1,2})-(\d{1,2})\b/)
  if (m) set(realDate(+m[1], +m[2], +m[3]) ? iso(+m[1], +m[2], +m[3]) : null)
  else if ((m = take(/\b(\d{1,2})\/(\d{1,2})\/(\d{4}|\d{2})\b/))) {
    const y = m[3].length === 2 ? 2000 + +m[3] : +m[3]
    set(realDate(y, +m[1], +m[2]) ? iso(y, +m[1], +m[2]) : null)
  } else if ((m = take(/\b(\d{1,2})\/(\d{1,2})\b/))) set(monthDay(+m[1], +m[2], today))
  else if ((m = take(new RegExp(`\\b(${MONTH_RE})\\.?\\s+(\\d{1,2})(?:st|nd|rd|th)?\\b(?:,?\\s+(\\d{4}))?`)))) {
    set(m[3] ? (realDate(+m[3], MONTH_NAMES[m[1]], +m[2]) ? iso(+m[3], MONTH_NAMES[m[1]], +m[2]) : null) : monthDay(MONTH_NAMES[m[1]], +m[2], today))
  } else if ((m = take(new RegExp(`\\b(\\d{1,2})(?:st|nd|rd|th)?\\s+(?:of\\s+)?(${MONTH_RE})\\b(?:,?\\s+(\\d{4}))?`)))) {
    set(m[3] ? (realDate(+m[3], MONTH_NAMES[m[2]], +m[1]) ? iso(+m[3], MONTH_NAMES[m[2]], +m[1]) : null) : monthDay(MONTH_NAMES[m[2]], +m[1], today))
  }
  if (bad) return null

  const ord = explicit ? null : take(/\b(\d{1,2})(?:st|nd|rd|th)\b/)
  const days = weekdaysIn(rest)
  if (/\d/.test(rest.replace(/\b(\d{1,2})(?:st|nd|rd|th)\b/g, ' '))) return null // a number nothing used

  if (explicit) {
    if (offsets.length || ord) return null
    if (days.length > 1 || (days.length === 1 && days[0] !== weekdayOf(explicit))) return null
    return explicit
  }
  if (offsets.length) {
    return offsets.length === 1 && days.length === 0 && !ord ? addDays(today, offsets[0]) : null
  }
  if (days.length > 1) return null
  if (days.length === 1) {
    // "the first monday of january", "monday next month", "last friday": more than a weekday, so not next week's
    if (WEEKDAY_QUALIFIER.test(rest)) return null
    if (!ord) {
      // Always after today: "monday" said on a Monday is next week's Monday
      return addDays(today, (days[0] - weekdayOf(today) + 7) % 7 || 7)
    }
    // "friday the 18th": the first date that is both, inside the booking window
    for (let k = 1; k <= 31; k++) {
      const d = addDays(today, k)
      if (weekdayOf(d) === days[0] && +d.slice(8) === +ord[1]) return d
    }
    return null
  }
  if (ord) {
    // "the 15th": the next 15th after today
    const day = +ord[1]
    const [y, mo] = today.split('-').map(Number)
    for (let k = 0; k < 13; k++) {
      const yy = y + Math.floor((mo - 1 + k) / 12)
      const mm = ((mo - 1 + k) % 12) + 1
      if (realDate(yy, mm, day) && iso(yy, mm, day) > today) return iso(yy, mm, day)
    }
  }
  return null
}

export type DateProblem = 'format' | 'today' | 'past' | 'sunday' | 'too_far' | 'weekday'

/** Why a date cannot be booked, or null when it can. */
export function dateProblem(
  value: string | null | undefined,
  today: string,
  userText: string,
): DateProblem | null {
  if (!value || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return 'format'
  const [y, m, d] = value.split('-').map(Number)
  if (!realDate(y, m, d)) return 'format'
  if (value === today) return 'today'
  if (value < today) return 'past'
  if (weekdayOf(value) === 0) return 'sunday'
  if (value > addDays(today, MAX_DAYS_AHEAD)) return 'too_far'
  const named = weekdaysIn(userText)
  if (named.length > 0 && !named.includes(weekdayOf(value))) return 'weekday'
  return null
}

/** The last gate for every date, from the parser or from the model. */
export function validDate(
  value: string | null | undefined,
  today: string,
  userText: string,
): string | null {
  return dateProblem(value, today, userText) === null ? (value as string) : null
}

// ═══ TIMES ═══

/** 'HH:MM' candidates for a bare hour: "2" can be 02:00 or 14:00. */
function hourCandidates(h: number, min: number): string[] {
  if (h > 23 || min > 59) return []
  const out = [h]
  if (h >= 1 && h <= 11) out.push(h + 12)
  return out.map(x => `${pad(x)}:${pad(min)}`)
}

/**
 * A message that does not name ONE wanted time: negated ("not 2pm", "anything but 2") or with
 * alternatives ("2pm or 10am"). Nothing may be booked from it, by code or by the model.
 */
export function timeIsUnclear(text: string): boolean {
  const t = norm(text)
  const clocks = new Set(t.match(/\b\d{1,2}(?::\d{2})?\s*[ap]\.?m\b|\b\d{1,2}:\d{2}\b/g) ?? [])
  // A position word next to a clock or a bare number ("the first one at 2pm", "first, 2") may disagree: ask which
  const position = /\b(?:first|second|third|fourth|fifth|last|1st|2nd|3rd|4th|5th)\b/.test(t)
  const number = /\d|\bnoon\b/.test(t.replace(/\b\d+(?:st|nd|rd|th)\b/g, ' '))
  return isNegated(t) || /\bor\b/.test(t) || clocks.size > 1 || (position && number)
}

/** A time written with am/pm or on a 24h clock; null when it could be read two ways. */
export function parseClockTime(text: string): string | null {
  const t = norm(text)
  if (timeIsUnclear(t)) return null
  let m = t.match(/\b(\d{1,2})(?::(\d{2}))?\s*([ap])\.?m\b/)
  if (m) {
    const h = +m[1]
    if (h < 1 || h > 12 || +(m[2] ?? 0) > 59) return null
    return `${pad((h % 12) + (m[3] === 'p' ? 12 : 0))}:${m[2] ?? '00'}`
  }
  if (/\bnoon\b/.test(t)) return '12:00'
  m = t.match(/\b([01]?\d|2[0-3]):([0-5]\d)\b/)
  if (m && (+m[1] >= 13 || m[1].length === 2)) return `${pad(+m[1])}:${m[2]}`
  return null
}

const ORDINALS: Record<string, number> = {
  first: 1, '1st': 1, second: 2, '2nd': 2, third: 3, '3rd': 3, fourth: 4, '4th': 4, fifth: 5, '5th': 5,
}

/** "first", "the second one", "last": a position by its word, base 0. A digit is never read here. */
function ordinalIndex(t: string, count: number): number | null {
  const w = words(t)
  if (w.includes('last') && count > 0) return count - 1
  for (const x of w) {
    const n = ORDINALS[x]
    if (n !== undefined) return n <= count ? n - 1 : null
  }
  return null
}

/**
 * A digit in a time answer is an HOUR, never a position; positions are only the words
 * first/second/third/last. A time is returned only when it is one of `slots` and the whole
 * message agrees with it.
 */
export function parseTime(text: string, slots: string[]): string | null {
  const t = norm(text)
  if (timeIsUnclear(t)) return null
  const list = slots.map(s => s.slice(0, 5))
  const only = (c: string[]): string | null => {
    const hit = c.filter(x => list.includes(x))
    return hit.length === 1 ? hit[0] : null
  }
  const ord = ordinalIndex(t, list.length)
  const byWord = ord === null ? null : list[ord]
  const noOrdinals = t.replace(/\b\d+(?:st|nd|rd|th)\b/g, ' ')

  // undefined: the message names no time; null: it names one that is not a slot (or is unclear)
  let byTime: string | null | undefined
  const clocks = noOrdinals.match(/\b\d{1,2}(?::\d{2})?\s*[ap]\.?m\b|\bnoon\b/g)
  const colons = noOrdinals.match(/\b\d{1,2}:\d{2}\b/g)
  const numbers = noOrdinals.match(/\d+/g)
  if (clocks) {
    const found = new Set(clocks.map(parseClockTime))
    byTime = found.size === 1 && !found.has(null) && list.includes([...found][0] as string) ? ([...found][0] as string) : null
  } else if (colons) {
    const found = new Set(colons.map(c => {
      const [h, mi] = c.split(':').map(Number)
      return h >= 13 || c.indexOf(':') === 2 ? `${pad(h)}:${pad(mi)}` : only(hourCandidates(h, mi))
    }))
    byTime = found.size === 1 && !found.has(null) && list.includes([...found][0] as string) ? ([...found][0] as string) : null
  } else if (numbers) {
    // "at 2", "2 o'clock", "2": an hour; two numbers say nothing clear
    byTime = numbers.length === 1 && numbers[0].length <= 2 ? only(hourCandidates(+numbers[0], 0)) : null
  }

  if (byTime === undefined) return byWord
  if (byWord !== null && byWord !== byTime) return null
  return byTime
}

// ═══ CHOICES ═══

/** Position in a list of `count` items, base 0. */
export function parseIndex(text: string, count: number): number | null {
  const t = norm(text)
  if (/\bor\b/.test(t)) return null // "first or last"
  // A number next to a date or a clock is not a position ("Dec 3", "3pm", "the one at 2pm")
  const month = new RegExp(`\\b(?:${MONTH_RE})\\b\\.?\\s*\\d|\\d(?:st|nd|rd|th)?\\s+(?:of\\s+)?(?:${MONTH_RE})\\b`)
  if (/[/:]/.test(t) || month.test(t) || /\d\s*[ap]\.?m\b/.test(t)) return null
  const byWord = ordinalIndex(t, count)
  if (byWord !== null || words(t).some(x => ORDINALS[x] !== undefined || x === 'last')) return byWord
  const nums = t.match(/\d+/g)
  if (!nums || nums.length !== 1) return null
  const n = +nums[0]
  return n >= 1 && n <= count ? n - 1 : null
}

export function parseServiceType(text: string): ServiceType | null {
  const t = norm(text)
  const found = new Set<ServiceType>()
  if (/\bdeep\b|\bspring clean/.test(t)) found.add('deep')
  if (/\bmov(e|ing)\b|\bmove-?(in|out)\b/.test(t)) found.add('move_in_out')
  if (/\bconstruction\b|\brenovation\b|\bremodel/.test(t)) found.add('post_construction')
  if (/\boffice\b/.test(t)) found.add('office')
  if (/\bregular\b|\bstandard\b|\brecurring\b|\bweekly\b|\bbi-?weekly\b/.test(t)) found.add('regular')
  // "visit" is the loosest word: it loses to any specific service in the same message
  if (found.size === 0 && /\bestimate\b|\bvisit\b|\bevaluation\b/.test(t)) found.add('visit')
  return found.size === 1 ? [...found][0] : null
}

export function parseChannel(text: string): 'sms' | 'whatsapp' | null {
  const t = norm(text)
  const whatsapp = /\bwhats\s?app\b|\bwhats\b|\bwpp\b|\bzap\b/.test(t)
  const sms = /\bsms\b|\btext(s|ing)?\b|\btexto\b/.test(t)
  if (whatsapp === sms) return null
  return whatsapp ? 'whatsapp' : 'sms'
}

/** '9:00' / '09:00' / '09:00:00' -> '09:00'; anything else (model output like '2pm') -> null. */
export function normalizeClock(text: string | null | undefined): string | null {
  const m = /^(\d{1,2}):(\d{2})(?::\d{2})?$/.exec((text ?? '').trim())
  return m && +m[1] <= 23 && +m[2] <= 59 ? `${pad(+m[1])}:${m[2]}` : null
}
