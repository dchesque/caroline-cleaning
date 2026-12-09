// lib/ai/replies.ts
// Every customer-facing reply Carol sends from the state machine. Pure functions:
// the model never writes these, so it cannot invent a date, price or area.
// A reply only uses what it receives in `data`.

import { formatPhoneUS } from '@/lib/formatters'

const WEEKDAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday']
const MONTHS = [
  'January', 'February', 'March', 'April', 'May', 'June',
  'July', 'August', 'September', 'October', 'November', 'December',
]

/** 'YYYY-MM-DD' -> 'Monday, December 14'. Built from the parts: no local-timezone Date parsing. */
export function formatDateLong(iso: string): string {
  const [y, m, d] = iso.slice(0, 10).split('-').map(Number)
  const weekday = new Date(Date.UTC(y, m - 1, d)).getUTCDay()
  return `${WEEKDAYS[weekday]}, ${MONTHS[m - 1]} ${d}`
}

/** 'HH:MM' or 'HH:MM:SS' (24h) -> '2:00 PM'. Anything else is not a time: ''. */
export function formatTime12(hhmm: string): string {
  const parts = /^(\d{1,2}):(\d{2})(?::\d{2})?$/.exec(hhmm)
  if (!parts || +parts[1] > 23 || +parts[2] > 59) return ''
  const [h, m] = [+parts[1], +parts[2]]
  return `${h % 12 === 0 ? 12 : h % 12}:${String(m).padStart(2, '0')} ${h < 12 ? 'AM' : 'PM'}`
}

export const SERVICE_NAMES: Record<string, string> = {
  regular: 'Regular cleaning',
  deep: 'Deep cleaning',
  move_in_out: 'Move-in/move-out cleaning',
  post_construction: 'Post-construction cleaning',
  office: 'Office cleaning',
  visit: 'Free estimate visit',
}

const serviceName = (code: string | null): string => (code && SERVICE_NAMES[code]) || 'Cleaning'

/** ', John' when the name is known, '' otherwise. */
const firstName = (name: string | null): string => (name ?? '').trim().split(/\s+/)[0]
const comma = (name: string | null): string => (firstName(name) ? `, ${firstName(name)}` : '')

const times = (slots: string[]): string => slots.map(formatTime12).join(', ')

const joinAnd = (items: string[]): string =>
  items.length <= 2 ? items.join(' and ') : `${items.slice(0, -1).join(', ')}, and ${items[items.length - 1]}`

const joinOr = (items: string[]): string =>
  items.length <= 2 ? items.join(' or ') : `${items.slice(0, -1).join(', ')}, or ${items[items.length - 1]}`

/** 120 -> '2 hours', 140 -> '2 hours 20 minutes', 45 -> '45 minutes'; not a positive number of minutes -> '' */
const duration = (total: number): string => {
  const mins = Math.round(total)
  if (!Number.isFinite(mins) || mins <= 0) return ''
  const h = Math.floor(mins / 60)
  const m = mins % 60
  const hPart = h === 0 ? '' : h === 1 ? '1 hour' : `${h} hours`
  const mPart = m === 0 ? '' : m === 1 ? '1 minute' : `${m} minutes`
  return [hPart, mPart].filter(Boolean).join(' ')
}

const MAX_CITIES = 8

type NoData = Record<string, never>
type Named = { name: string | null }
type Visit = { date: string; time: string }

/** The preferred time of a call back scheduled when the customer gave none that could be read. */
export const ANY_TIME = 'any time'

/** What the customer reads when a general question cannot be answered from what the admin stored. */
export const FAQ_FALLBACK = "I don't have that information, but our team can help. Would you like a call back?"

export const REPLIES = {
  // ── Phone and identity ──
  ask_phone_lookup: (_: NoData) => 'Could you share your phone number so I can pull up your account? 😊',
  ask_correct_phone: (_: NoData) => 'No problem! What is the correct phone number? 😊',
  ask_phone_retry: (_: NoData) =>
    "I'll need your phone number to help with that. Could you share it with me?",
  invalid_phone: (_: NoData) =>
    'Hmm, I could not catch that. Could you type your phone number like (704) 555-1234?',
  max_retries_phone: (_: NoData) =>
    "Sorry, I couldn't catch your phone number. Would you like someone from our team to call you back?",
  confirm_phone: (d: { phone: string }) =>
    `Just to confirm: your number is ${formatPhoneUS(d.phone)}, correct?`,
  ask_name: (_: NoData) => "Nice to meet you! What's your name?",
  greet_returning: (d: Named) => `Hi${comma(d.name)}, welcome back! How can I help you today?`,
  ask_intent: (d: Named) =>
    `How can I help you${comma(d.name)}? I can schedule a visit, cancel or reschedule one, or answer your questions.`,
  no_client_id: (_: NoData) =>
    'Sorry, something went wrong on my side. Could you share your phone number again so we can start over?',

  // ── The texted code that opens an existing account: none of these may name the customer ──
  verify_code_sent: (_: NoData) =>
    'I found an account with this number. I just texted a 6-digit code to it — please type the code here.',
  verify_code_resent: (_: NoData) => 'I just texted you a new 6-digit code — please type it here.',
  verify_ask_code: (_: NoData) =>
    'Before I can open your account, please type the 6-digit code I texted you. Type resend if you need a new one.',
  verify_wrong_code: (_: NoData) =>
    "That code doesn't match. Please type the 6-digit code I texted you, or type resend to get a new one.",
  verify_expired: (_: NoData) => "That code has expired. Type resend and I'll text you a new one.",
  verify_failed: (_: NoData) =>
    "I couldn't verify this number, so I can't open the account in this chat. Would you like someone from our team to call you back?",
  verify_unavailable: (_: NoData) =>
    "I can't text a verification code to this number right now, so I can't open the account in this chat. Would you like someone from our team to call you back?",

  // ── New customer ──
  explain_first_visit: (d: Named) =>
    `Thanks${comma(d.name)}! Your first visit is free: we come see the property in person so we can plan the cleaning. What is the full address, including the ZIP code?`,
  explain_first_visit_returning: (d: Named) =>
    `Welcome back${comma(d.name)}! Since this is your first service, we start with a free in-person visit to evaluate the property. What type of cleaning are you thinking about (regular, deep, move-in/out)?`,
  ask_visit_preferences: (d: Named) =>
    `What type of cleaning do you need${comma(d.name)}, and is there anything specific you'd like us to know?`,
  ask_address_again: (_: NoData) =>
    "I didn't catch the address. Could you send the street, number, city and ZIP code?",
  ask_zip: (d: { address: string }) =>
    `Thanks! I still need the ZIP code for ${d.address}. What is it?`,
  zip_not_covered: (d: Named & { cities: string[] }) =>
    `I'm sorry${comma(d.name)}, we don't cover your area yet.${d.cities.length ? ` We currently serve ${d.cities.slice(0, MAX_CITIES).join(', ')}${d.cities.length > MAX_CITIES ? ', and nearby areas' : ''}.` : ''}`,
  confirm_address: (d: { address: string }) =>
    `Is ${d.address} still the right address for your visit?`,

  // ── Booking ──
  ask_service_type: (_: NoData) =>
    'Which service would you like: Regular cleaning, Deep cleaning, Move-in/move-out cleaning, or a free estimate visit?',
  ask_addons: (d: { addons: { name: string; description: string | null }[]; service_type: string | null }) =>
    `Would you like to add anything to your ${serviceName(d.service_type).toLowerCase()}?\n` +
    d.addons.map(a => `• ${a.name}${a.description ? ` — ${a.description}` : ''}`).join('\n') +
    '\nYou can pick one or more, or say skip.',
  ask_date: (_: NoData) => 'What date works best for you?',
  invalid_date: (_: NoData) =>
    "I couldn't understand that date. Could you try again, like \"next Friday\" or 12/14?",
  // The weekday of a date on a day the settings (operating_days) leave out
  date_closed: (d: { date: string }) =>
    `We don't work on ${formatDateLong(d.date).split(',')[0]}s. Could you pick another date?`,
  date_in_past: (_: NoData) => 'That date has already passed. Could you pick a future date?',
  date_same_day: (_: NoData) =>
    "I can't book a visit for today. Could you pick a date from tomorrow on?",
  date_too_far: (d: { days: number }) =>
    `I can only book up to ${d.days} days ahead. Could you pick an earlier date?`,
  date_weekday_mismatch: (d: { date: string }) =>
    `${formatDateLong(d.date)} doesn't match the day you mentioned. Which date did you mean?`,
  ask_time: (d: { date: string; slots: string[] }) =>
    `On ${formatDateLong(d.date)} I have these times open: ${times(d.slots)}. Which one works for you?`,
  invalid_time: (d: { slots: string[] }) =>
    `I didn't catch the time. These are open: ${times(d.slots)}. Which one works for you?`,
  time_not_available: (d: { time: string; slots: string[] }) =>
    `${formatTime12(d.time)} is not open that day. I can do ${joinOr(d.slots.map(formatTime12))}. Which one works?`,
  need_address: (_: NoData) =>
    'I need your address before I can schedule. What is the full address, including the ZIP code?',
  booking_error: (_: NoData) =>
    'Sorry, something went wrong while booking. Could you try again?',
  // The customer already has 3 visits ahead, or this connection booked 3 in the last hour: a person takes over
  booking_limit: (_: NoData) =>
    "I can't book another visit from this chat right now. Would you like someone from our team to call you to arrange it?",
  no_slots_alternatives: (d: { date: string; alternatives: { date: string; slots: string[] }[] }) =>
    `I have nothing open on ${formatDateLong(d.date)}. The closest openings are:\n` +
    d.alternatives.map(a => `• ${formatDateLong(a.date)}: ${times(a.slots)}`).join('\n') +
    '\nWhich day works for you?',
  no_slots_at_all: (_: NoData) =>
    "I'm sorry, I can't find any open times right now. Would you like to try a different date?",
  confirm_summary: (d: {
    name: string | null; phone: string; address: string; service: string
    date: string; time: string; duration: number; addons?: string[]
  }) =>
    `Here's what I have${comma(d.name)}:\n` +
    `• Service: ${serviceName(d.service)}${duration(d.duration) ? ` (about ${duration(d.duration)})` : ''}\n` +
    // The model picked them from the customer's words: shown so a wrong one can be refused before it is written
    (d.addons?.length ? `• Add-ons: ${d.addons.join(', ')}\n` : '') +
    `• Date: ${formatDateLong(d.date)}\n` +
    `• Time: ${formatTime12(d.time)}\n` +
    `• Address: ${d.address}\n` +
    `• Phone: ${formatPhoneUS(d.phone)}\n` +
    'Should I book it? (yes / no / change something)',
  booking_correction: (_: NoData) =>
    "No problem, let's pick a new date. What day works for you?",
  summary_change_address: (_: NoData) =>
    'No problem. What is the right address, including the ZIP code?',
  // The correction did not say what is wrong. A move keeps the service and the add-ons of the visit it replaces.
  summary_what_change: (d: { move: boolean; addons?: boolean }) =>
    `No problem. What would you like to change: ${d.move ? '' : `the service, ${d.addons ? 'the add-ons, ' : ''}`}the date, the time or the address?`,
  // Said before the add-on list is shown again (ask_addons follows in the same reply)
  summary_change_addons: (_: NoData) => "No problem, let's go over the add-ons again.",
  booking_cancelled_by_user: (_: NoData) =>
    "No problem, I won't book it. Would you like to pick another date, or is there anything else I can help with?",
  // Said in the same reply that books. The only message that follows is the reminder text (the reminders cron)
  done_booking: (d: Named & Visit) =>
    `You're all set${comma(d.name)}! Your visit is booked for ${formatDateLong(d.date)} at ${formatTime12(d.time)}. We'll text you a reminder before the visit.`,

  // ── Cancel and reschedule ──
  no_upcoming_appointments: (d: Named) =>
    `${firstName(d.name) ? `${firstName(d.name)}, you` : 'You'} have no upcoming visits. Would you like to schedule one?`,
  show_appointments: (d: { appointments: { date: string; time: string; service: string }[] }) =>
    'Here are your upcoming visits:\n' +
    d.appointments.map((a, i) => `${i + 1}. ${formatDateLong(a.date)} at ${formatTime12(a.time)} — ${serviceName(a.service)}`).join('\n') +
    '\nWhich one? (reply with the number)',
  invalid_selection: (_: NoData) =>
    "I couldn't tell which visit you mean. Could you reply with the number from the list?",
  confirm_cancel: (d: Visit) =>
    `Just to confirm: you'd like to cancel your visit on ${formatDateLong(d.date)} at ${formatTime12(d.time)}? (yes / no)`,
  confirm_reschedule: (d: Visit) =>
    `Just to confirm: you'd like to reschedule your visit on ${formatDateLong(d.date)} at ${formatTime12(d.time)}? (yes / no)`,
  cancel_success: (d: Visit) =>
    `Done — your visit on ${formatDateLong(d.date)} at ${formatTime12(d.time)} is cancelled. Anything else I can help with?`,
  cancel_error: (_: NoData) =>
    'Sorry, I could not cancel that visit. Could you try again?',
  // The service found no such upcoming visit of this client: trying again would not help. The fresh list follows.
  cancel_not_found: (_: NoData) => 'That visit is no longer on the schedule, so there is nothing to cancel.',
  cancel_aborted: (_: NoData) =>
    "Okay, I've kept your visit as it is. Is there anything else I can help with?",
  // The visit is named when it is at hand (a "no" to the new time, several turns after the visit was chosen)
  reschedule_aborted: (d: Partial<Visit>) =>
    `Okay, I've kept your visit${d.date && d.time ? ` on ${formatDateLong(d.date)} at ${formatTime12(d.time)}` : ''} as it is. Is there anything else I can help with?`,
  // The old visit is cancelled only when the new one is booked, so it must not be called cancelled here.
  reschedule_pick_date: (_: NoData) => 'Sure, what new date would you like?',
  reschedule_done: (d: Visit & { old_date: string; old_time: string }) =>
    `Done — I moved your visit from ${formatDateLong(d.old_date)} at ${formatTime12(d.old_time)} to ${formatDateLong(d.date)} at ${formatTime12(d.time)}.`,
  // The new visit is booked but the old one could not be cancelled: say so, a person removes it
  reschedule_old_kept: (d: Visit) =>
    `Your new visit is booked for ${formatDateLong(d.date)} at ${formatTime12(d.time)}. I couldn't remove your earlier visit, so our team will take care of that.`,

  // ── Callback ──
  ask_callback_time: (_: NoData) => 'What time works best for a call back?',
  callback_need_phone: (_: NoData) =>
    'I need a phone number to schedule the call back. What is the best number?',
  callback_error: (_: NoData) =>
    'Sorry, I could not schedule the call back. Could you try again in a moment?',
  callback_scheduled: (d: Named & { time: string }) => {
    // The time is HH:MM or ANY_TIME; what the customer wrote goes in the call-back note, not in this reply
    const clock = formatTime12(d.time)
    return `Done${comma(d.name)}! Someone from our team will call you ${clock ? `around ${clock}` : 'back'}.`
  },

  // ── Extra info ──
  ask_pet_info: (_: NoData) => 'Tell me about your pets: how many, what kind, and anything we should know?',
  pet_info_saved: (_: NoData) => 'Got it, I saved that about your pets. Our team loves animals!',
  ask_allergy_info: (_: NoData) =>
    'What are you allergic or sensitive to? That way we know which products to avoid.',
  allergy_info_saved: (_: NoData) =>
    "Got it, I saved that. We'll be careful with the cleaning products.",
  // Pet or allergy info kept in the chat until there is a client record to write it to: not "saved" yet
  info_noted: (_: NoData) => "Got it, I've made a note of that.",
  ask_update_details: (_: NoData) =>
    'What would you like to update: your name, address or email?',
  // The saved value is shown: the model read it from the customer's words, so the customer checks it here
  info_updated: (d: { saved: { label: string; value: string }[] }) =>
    `Done, I updated ${joinAnd(d.saved.map(s => `your ${s.label} to ${s.value}`))}.`,
  update_failed: (_: NoData) =>
    "Sorry, I couldn't save that. Would you like to try again, or have someone from our team call you back?",

  // ── Not understood / errors ──
  callback_offer: (_: NoData) => "I'm having trouble understanding. Would you like someone to call you back?",
  callback_offer_for: (d: { item: 'name' | 'address' | 'ZIP code' }) =>
    `I'm having trouble capturing your ${d.item}. Would you like someone to call you back?`,
  ask_callback_time_again: (_: NoData) =>
    "I couldn't understand the time. Can you provide it in a format like '2:00 PM' or '14:00'?",
  availability_error: (_: NoData) =>
    "I had trouble checking availability. Let's try a different date. What day works for you?",
  need_zip: (_: NoData) =>
    'I need your ZIP code to check if we serve your area. Could you share your address with ZIP?',
  need_zip_update: (_: NoData) =>
    'I need the ZIP code with your new address. Could you send the full address, including the ZIP code?',
  zip_check_error: (_: NoData) =>
    'I had trouble checking your area. Could you confirm your address with ZIP code?',
  anything_else: (_: NoData) => 'Is there anything else I can help you with?',

  // ── Deflections ──
  deflect_price: (_: NoData) =>
    "I can't give prices in chat because every home is different. Your first visit is free and in person, so we can see the space. Want me to schedule it?",
  guardrail: (_: NoData) =>
    'I can only help with cleaning and scheduling. Is there something in that area I can help you with?',
  goodbye: (d: Named) => `Thanks for chatting${comma(d.name)}! Have a great day.`,
}

export type ReplyKey = keyof typeof REPLIES
