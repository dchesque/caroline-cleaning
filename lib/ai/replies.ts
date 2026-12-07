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

/** 'HH:MM' (24h, seconds tolerated) -> '2:00 PM'. */
export function formatTime12(hhmm: string): string {
  const [h, m] = hhmm.split(':').map(Number)
  return `${h % 12 === 0 ? 12 : h % 12}:${String(m).padStart(2, '0')} ${h < 12 ? 'AM' : 'PM'}`
}

const SERVICE_NAMES: Record<string, string> = {
  regular: 'Regular cleaning',
  deep: 'Deep cleaning',
  move_in_out: 'Move-in/move-out cleaning',
  post_construction: 'Post-construction cleaning',
  office: 'Office cleaning',
  visit: 'Free estimate visit',
}

const serviceName = (code: string | null): string => (code && SERVICE_NAMES[code]) || 'Cleaning'

/** ', John' when the name is known, '' otherwise. */
const comma = (name: string | null): string => (name ? `, ${name.split(' ')[0]}` : '')

const times = (slots: string[]): string => slots.map(formatTime12).join(', ')

const joinOr = (items: string[]): string =>
  items.length <= 2 ? items.join(' or ') : `${items.slice(0, -1).join(', ')}, or ${items[items.length - 1]}`

const hours = (minutes: number): string => {
  const h = minutes / 60
  return h === 1 ? '1 hour' : `${h} hours`
}

type NoData = Record<string, never>
type Named = { name: string | null }
type Visit = { date: string; time: string }

export const REPLIES = {
  // ── Phone and identity ──
  ask_phone: (_: NoData) =>
    'Hi, I\'m Carol from Chesque Premium Cleaning! To get started, could you share your phone number with me?',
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
    `I'm sorry${comma(d.name)}, we don't cover your area yet.${d.cities.length ? ` We currently serve ${d.cities.join(', ')}.` : ''}`,
  confirm_address: (d: { address: string }) =>
    `Is ${d.address} still the right address for your visit?`,

  // ── Booking ──
  ask_service_type: (_: NoData) =>
    'Which service would you like: Regular cleaning, Deep cleaning, Move-in/move-out cleaning, or a free estimate visit?',
  ask_addons: (d: { addons_list: string; service_type: string | null }) =>
    `Would you like to add anything to your ${serviceName(d.service_type).toLowerCase()}?\n${d.addons_list}\nYou can pick one or more, or say skip.`,
  ask_date: (_: NoData) => 'What date works best for you?',
  invalid_date: (_: NoData) =>
    "I couldn't understand that date. Could you try again, like \"next Friday\" or 12/14?",
  date_is_sunday: (_: NoData) => "We don't work on Sundays. Could you pick another date?",
  date_in_past: (_: NoData) => 'That date has already passed. Could you pick a future date?',
  ask_time: (d: { date: string; slots: string[] }) =>
    `On ${formatDateLong(d.date)} I have these times open: ${times(d.slots)}. Which one works for you?`,
  invalid_time: (d: { slots: string[] }) =>
    `I didn't catch the time. These are open: ${times(d.slots)}. Which one works for you?`,
  time_not_available: (d: { time: string; slots: string[] }) =>
    `${formatTime12(d.time)} is not open that day. I can do ${joinOr(d.slots.map(formatTime12))}. Which one works?`,
  booking_conflict: (d: { time: string; slots: string[] }) =>
    `Sorry, ${formatTime12(d.time)} was just taken.${d.slots.length ? ` I can still do ${joinOr(d.slots.map(formatTime12))}.` : ''} Which other time or date works for you?`,
  need_address: (_: NoData) =>
    'I need your address before I can schedule. What is the full address, including the ZIP code?',
  booking_error: (_: NoData) =>
    'Sorry, something went wrong while booking. Could you try again?',
  no_slots_alternatives: (d: { date: string; alternatives: { date: string; slots: string[] }[] }) =>
    `I have nothing open on ${formatDateLong(d.date)}. The closest openings are:\n` +
    d.alternatives.map(a => `• ${formatDateLong(a.date)}: ${times(a.slots)}`).join('\n') +
    '\nWhich day works for you?',
  no_slots_at_all: (_: NoData) =>
    "I'm sorry, I can't find any open times right now. Would you like to try a different date?",
  confirm_summary: (d: {
    name: string | null; phone: string; address: string; service: string
    date: string; time: string; duration: number
  }) =>
    `Here's what I have${comma(d.name)}:\n` +
    `• Service: ${serviceName(d.service)} (about ${hours(d.duration)})\n` +
    `• Date: ${formatDateLong(d.date)}\n` +
    `• Time: ${formatTime12(d.time)}\n` +
    `• Address: ${d.address}\n` +
    `• Phone: ${formatPhoneUS(d.phone)}\n` +
    'Should I book it? (yes / no / change something)',
  booking_correction: (_: NoData) =>
    "No problem, let's pick a new date. What day works for you?",
  booking_cancelled_by_user: (_: NoData) =>
    "No problem, I won't book it. Would you like to pick another date, or is there anything else I can help with?",
  ask_preference: (_: NoData) =>
    'Would you like your confirmation by SMS or WhatsApp?',
  ask_preference_again: (_: NoData) => "Sorry, I didn't get that. SMS or WhatsApp?",
  done_booking: (d: Named & Visit) =>
    `You're all set${comma(d.name)}! Your cleaning is booked for ${formatDateLong(d.date)} at ${formatTime12(d.time)}. We'll send you a reminder before the visit.`,

  // ── Cancel and reschedule ──
  no_upcoming_appointments: (d: Named) =>
    `${d.name ? `${d.name.split(' ')[0]}, you` : 'You'} have no upcoming visits. Would you like to schedule one?`,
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
  cancel_aborted: (_: NoData) =>
    "Okay, I've kept your visit as it is. Is there anything else I can help with?",
  reschedule_aborted: (_: NoData) =>
    "Okay, I've kept your visit as it is. Is there anything else I can help with?",
  // The old visit is cancelled only when the new one is booked, so it must not be called cancelled here.
  reschedule_pick_date: (_: NoData) => 'Sure, what new date would you like?',

  // ── Callback ──
  ask_callback_time: (_: NoData) => 'What time works best for a call back?',
  callback_need_phone: (_: NoData) =>
    'I need a phone number to schedule the call back. What is the best number?',
  callback_error: (_: NoData) =>
    'Sorry, I could not schedule the call back. Could you try again in a moment?',
  callback_scheduled: (d: Named & { time: string }) =>
    `Done${comma(d.name)}! Someone from our team will call you around ${/^\d{1,2}:\d{2}$/.test(d.time) ? formatTime12(d.time) : d.time}.`,

  // ── Extra info ──
  ask_pet_info: (_: NoData) => 'Tell me about your pets: how many, what kind, and anything we should know?',
  pet_info_saved: (_: NoData) => 'Got it, I saved that about your pets. Our team loves animals!',
  ask_allergy_info: (_: NoData) =>
    'What are you allergic or sensitive to? That way we know which products to avoid.',
  allergy_info_saved: (_: NoData) =>
    "Got it, I saved that. We'll be careful with the cleaning products.",
  ask_update_details: (_: NoData) =>
    'What would you like to update: your name, phone, address or email?',
  info_updated: (d: { fields: string }) =>
    d.fields ? `Done, I updated your ${d.fields}.` : 'Done, your information is updated.',

  // ── Deflections ──
  deflect_price: (_: NoData) =>
    "I can't give prices in chat because every home is different. Your first visit is free and in person, so we can see the space. Want me to schedule it?",
  guardrail: (_: NoData) =>
    'I can only help with cleaning and scheduling. Is there something in that area I can help you with?',
  goodbye: (d: Named) => `Thanks for chatting${comma(d.name)}! Have a great day.`,
}

export type ReplyKey = keyof typeof REPLIES
