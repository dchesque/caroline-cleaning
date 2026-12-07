// lib/ai/state-machine/parsers.ts
// Deterministic readers for what the customer types. Pure: "today" is an argument, nothing reads the clock.
// `null` means "not understood": the caller asks again, it never guesses.

export const SERVICE_TYPES = [
  'regular', 'deep', 'move_in_out', 'post_construction', 'office', 'visit',
] as const
export type ServiceType = (typeof SERVICE_TYPES)[number]

const MAX_DAYS_AHEAD = 90

const norm = (text: string): string =>
  (text ?? '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/[‘’]/g, "'")
    .trim()

const words = (t: string): string[] => t.match(/[a-z0-9']+/g) ?? []

// ═══ YES / NO / CORRECTION ═══

const CORRECTION = [
  /\b(change|changing|wrong|incorrect|mistake|instead|different|switch)\b/,
  /\bmake it\b/,
  /\bactually\b/,
  /\b(no|yes|yeah|ok|okay),? wait\b/,
  /\bhold on\b/,
  /\bnot (the )?(right|correct)\b/,
]
const YES_WORDS = new Set([
  'yes', 'yeah', 'yep', 'yup', 'yea', 'ya', 'sure', 'ok', 'okay', 'k', 'correct',
  'absolutely', 'definitely', 'sim', 'confirm', 'confirmed', 'perfect', 'fine',
])
const YES_PHRASES = [
  'sounds good', 'sounds great', 'that works', 'works for me', 'book it', 'go ahead', 'please do',
  'do it', 'of course', "that's right", 'thats right', 'looks good', 'all good', "that's correct",
  'thats correct', 'that is correct', 'yes please', 'no problem', 'no worries',
]
// 'cancel' is a no: on doubt ("ok cancel it") the answer is "ask again", never an action
const NO_WORDS = new Set(['no', 'nope', 'nah', 'nao', "don't", 'dont', 'never', 'not', 'cancel'])
const YES_EMOJI = ['👍', '👌', '✅']
const NO_EMOJI = ['👎', '❌']

export function parseYesNo(text: string): 'yes' | 'no' | 'correction' | null {
  let t = norm(text)
  if (!t) return null
  if (CORRECTION.some(r => r.test(t))) return 'correction'

  if (t.includes('?')) {
    // A question is an answer only when nothing but yes/no is in it ("sure?")
    const bare = words(t)
    return bare.length === 1 && YES_WORDS.has(bare[0]) ? 'yes' : bare.length === 1 && NO_WORDS.has(bare[0]) ? 'no' : null
  }

  let yes = YES_EMOJI.some(e => t.includes(e))
  const no = NO_EMOJI.some(e => t.includes(e))
  // "no problem" is a yes, and must not count as a "no"
  for (const p of YES_PHRASES) {
    if (t.includes(p)) {
      yes = true
      t = t.split(p).join(' ')
    }
  }
  const w = words(t)
  yes = yes || w.some(x => YES_WORDS.has(x))
  const negative = no || w.some(x => NO_WORDS.has(x)) || t.includes('do not')

  if (yes && !negative) return 'yes'
  if (negative && !yes) return 'no'
  if (negative && yes) return /^(no|nope|nah|nao|don't|dont|do not|cancel)\b/.test(t) ? 'no' : null
  return null
}

// ═══ DATES ═══

const WEEKDAY_NAMES: Record<string, number> = {
  sunday: 0, monday: 1, tuesday: 2, wednesday: 3, thursday: 4, friday: 5, saturday: 6,
  mon: 1, tue: 2, tues: 2, wed: 3, thu: 4, thur: 4, thurs: 4, fri: 5,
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
const weekdayOf = (s: string): number => {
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
  for (const w of words(norm(text))) {
    const d = WEEKDAY_NAMES[w]
    if (d !== undefined && !out.includes(d)) out.push(d)
  }
  return out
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

export function parseDate(text: string, today: string): string | null {
  const t = norm(text)
  if (!t) return null

  let m = t.match(/\b(\d{4})-(\d{1,2})-(\d{1,2})\b/)
  if (m) return realDate(+m[1], +m[2], +m[3]) ? iso(+m[1], +m[2], +m[3]) : null

  m = t.match(/\b(\d{1,2})\/(\d{1,2})\/(\d{4}|\d{2})\b/)
  if (m) {
    const y = m[3].length === 2 ? 2000 + +m[3] : +m[3]
    return realDate(y, +m[1], +m[2]) ? iso(y, +m[1], +m[2]) : null
  }
  m = t.match(/\b(\d{1,2})\/(\d{1,2})\b/)
  if (m) return monthDay(+m[1], +m[2], today)

  const monthFirst = t.match(new RegExp(`\\b(${MONTH_RE})\\.?\\s+(\\d{1,2})(?:st|nd|rd|th)?\\b(?:,?\\s+(\\d{4}))?`))
  const dayFirst = t.match(new RegExp(`\\b(\\d{1,2})(?:st|nd|rd|th)?\\s+(?:of\\s+)?(${MONTH_RE})\\b(?:,?\\s+(\\d{4}))?`))
  const md = monthFirst
    ? { m: MONTH_NAMES[monthFirst[1]], d: +monthFirst[2], y: monthFirst[3] }
    : dayFirst ? { m: MONTH_NAMES[dayFirst[2]], d: +dayFirst[1], y: dayFirst[3] } : null
  if (md) {
    if (md.y) return realDate(+md.y, md.m, md.d) ? iso(+md.y, md.m, md.d) : null
    return monthDay(md.m, md.d, today)
  }

  const w = words(t)
  if (w.includes('today')) return today
  if (w.includes('tomorrow') || w.includes('tmrw') || w.includes('tomorow')) return addDays(today, 1)

  const days = weekdaysIn(t)
  if (days.length === 1) {
    // Always after today: "monday" said on a Monday is next week's Monday
    const delta = (days[0] - weekdayOf(today) + 7) % 7 || 7
    return addDays(today, delta)
  }
  if (days.length > 1) return null

  // "the 15th": the next 15th after today
  const ord = t.match(/\b(\d{1,2})(?:st|nd|rd|th)\b/)
  if (ord) {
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

/** The last gate for every date, from the parser or from the model. */
export function validDate(
  value: string | null | undefined,
  today: string,
  userText: string,
): string | null {
  if (!value || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return null
  const [y, m, d] = value.split('-').map(Number)
  if (!realDate(y, m, d)) return null
  if (value <= today) return null
  if (weekdayOf(value) === 0) return null
  if (value > addDays(today, MAX_DAYS_AHEAD)) return null
  const named = weekdaysIn(userText)
  if (named.length > 0 && !named.includes(weekdayOf(value))) return null
  return value
}

// ═══ TIMES ═══

/** 'HH:MM' candidates for a bare hour: "2" can be 02:00 or 14:00. */
function hourCandidates(h: number, min: number): string[] {
  if (h > 23 || min > 59) return []
  const out = [h]
  if (h >= 1 && h <= 11) out.push(h + 12)
  return out.map(x => `${pad(x)}:${pad(min)}`)
}

/** A time written with am/pm or on a 24h clock; null when it could be read two ways. */
export function parseClockTime(text: string): string | null {
  const t = norm(text)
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

export function parseTime(text: string, slots: string[]): string | null {
  const t = norm(text)
  const list = slots.map(s => s.slice(0, 5))
  const only = (c: string[]): string | null => {
    const hit = c.filter(x => list.includes(x))
    return hit.length === 1 ? hit[0] : null
  }

  const clock = parseClockTime(t)
  if (clock) return list.includes(clock) ? clock : null

  // "2:00" with no am/pm
  let m = t.match(/\b(\d{1,2}):(\d{2})\b/)
  if (m) return only(hourCandidates(+m[1], +m[2]))

  // "at 2", "2 o'clock"
  m = t.match(/\bat\s+(\d{1,2})\b/) ?? t.match(/\b(\d{1,2})\s*o'?clock\b/)
  if (m) return only(hourCandidates(+m[1], 0))

  // "the first one", "2": a position in the list
  const idx = parseIndex(t, list.length)
  if (idx !== null) return list[idx]

  // A bare hour that is not a position ("10")
  m = t.match(/^\D*(\d{1,2})\D*$/)
  if (m) return only(hourCandidates(+m[1], 0))
  return null
}

// ═══ CHOICES ═══

const ORDINALS: Record<string, number> = {
  first: 1, '1st': 1, second: 2, '2nd': 2, third: 3, '3rd': 3, fourth: 4, '4th': 4, fifth: 5, '5th': 5,
}

/** Position in a list of `count` items, base 0. */
export function parseIndex(text: string, count: number): number | null {
  const t = norm(text)
  const w = words(t)
  if (w.includes('last') && count > 0) return count - 1
  for (const x of w) {
    const n = ORDINALS[x]
    if (n !== undefined) return n <= count ? n - 1 : null
  }
  // A number next to a date or a clock is not a position ("Dec 3", "3pm")
  if (/[/:]/.test(t) || new RegExp(`\\b(${MONTH_RE})\\b|\\b[ap]\\.?m\\b`).test(t)) return null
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
