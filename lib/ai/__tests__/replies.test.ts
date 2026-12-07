import { REPLIES, formatDateLong, formatTime12, type ReplyKey } from '../replies'

describe('formatters', () => {
  it('formats dates and times', () => {
    expect(formatDateLong('2026-12-14')).toBe('Monday, December 14')
    expect(formatTime12('14:00')).toBe('2:00 PM')
    expect(formatTime12('09:30')).toBe('9:30 AM')
    expect(formatTime12('00:15')).toBe('12:15 AM')
    expect(formatTime12('12:00')).toBe('12:00 PM')
  })
})

describe('replies that carry facts', () => {
  it('confirm_summary', () => {
    expect(REPLIES.confirm_summary({
      name: 'John Smith', phone: '7045551234', address: '123 Main St, Fort Mill, SC 29708',
      service: 'regular', date: '2026-12-14', time: '14:00', duration: 120,
    })).toBe(
`Here's what I have, John:
• Service: Regular cleaning (about 2 hours)
• Date: Monday, December 14
• Time: 2:00 PM
• Address: 123 Main St, Fort Mill, SC 29708
• Phone: (704) 555-1234
Should I book it? (yes / no / change something)`)
  })

  it('ask_time', () => {
    expect(REPLIES.ask_time({ date: '2026-12-14', slots: ['10:00', '14:00'] })).toBe(
      'On Monday, December 14 I have these times open: 10:00 AM, 2:00 PM. Which one works for you?')
  })

  it('no_slots_alternatives', () => {
    expect(REPLIES.no_slots_alternatives({
      date: '2026-12-14',
      alternatives: [{ date: '2026-12-15', slots: ['09:00'] }, { date: '2026-12-16', slots: ['10:00', '13:00'] }],
    })).toBe(
`I have nothing open on Monday, December 14. The closest openings are:
• Tuesday, December 15: 9:00 AM
• Wednesday, December 16: 10:00 AM, 1:00 PM
Which day works for you?`)
  })

  it('done_booking', () => {
    expect(REPLIES.done_booking({ name: 'John Smith', date: '2026-12-14', time: '14:00' })).toBe(
      "You're all set, John! Your cleaning is booked for Monday, December 14 at 2:00 PM. We'll send you a reminder before the visit.")
  })

  it('time_not_available', () => {
    expect(REPLIES.time_not_available({ time: '15:00', slots: ['10:00', '14:00'] })).toBe(
      '3:00 PM is not open that day. I can do 10:00 AM or 2:00 PM. Which one works?')
  })

  it('show_appointments', () => {
    expect(REPLIES.show_appointments({
      appointments: [{ date: '2026-12-14', time: '14:00', service: 'regular' }, { date: '2026-12-21', time: '09:00', service: 'deep' }],
    })).toBe(
`Here are your upcoming visits:
1. Monday, December 14 at 2:00 PM — Regular cleaning
2. Monday, December 21 at 9:00 AM — Deep cleaning
Which one? (reply with the number)`)
  })

  it('cancel_success', () => {
    expect(REPLIES.cancel_success({ date: '2026-12-14', time: '14:00' })).toBe(
      'Done — your visit on Monday, December 14 at 2:00 PM is cancelled. Anything else I can help with?')
  })

  it('reschedule_pick_date does not say the old visit was cancelled', () => {
    expect(REPLIES.reschedule_pick_date({}).toLowerCase()).not.toContain('cancel')
  })

  it('zip_not_covered never invents areas', () => {
    expect(REPLIES.zip_not_covered({ name: null, cities: [] })).not.toMatch(/Charlotte|Fort Mill/)
  })
})

const VISIT = { date: '2026-12-14', time: '14:00' }
const SAMPLE: { [K in ReplyKey]: Parameters<(typeof REPLIES)[K]>[0] } = {
  ask_phone: {}, ask_phone_retry: {}, invalid_phone: {}, max_retries_phone: {},
  confirm_phone: { phone: '7045551234' },
  ask_name: {}, greet_returning: { name: 'John Smith' }, ask_intent: { name: 'John Smith' }, no_client_id: {},
  explain_first_visit: { name: 'John Smith' }, explain_first_visit_returning: { name: 'John Smith' },
  ask_visit_preferences: { name: 'John Smith' }, ask_address_again: {},
  ask_zip: { address: '123 Main St' },
  zip_not_covered: { name: 'John Smith', cities: ['Charlotte, NC', 'Fort Mill, SC'] },
  confirm_address: { address: '123 Main St, Fort Mill, SC 29708' },
  ask_service_type: {},
  ask_addons: { addons_list: '• Inside oven\n• Inside fridge', service_type: 'deep' },
  ask_date: {}, invalid_date: {}, date_is_sunday: {}, date_in_past: {},
  ask_time: { date: '2026-12-14', slots: ['10:00', '14:00'] },
  invalid_time: { slots: ['10:00', '14:00'] },
  time_not_available: { time: '15:00', slots: ['10:00', '14:00'] },
  booking_conflict: { time: '14:00', slots: ['10:00', '15:30'] },
  need_address: {}, booking_error: {},
  no_slots_alternatives: { date: '2026-12-14', alternatives: [{ date: '2026-12-15', slots: ['09:00'] }] },
  no_slots_at_all: {},
  confirm_summary: {
    name: 'John Smith', phone: '7045551234', address: '123 Main St, Fort Mill, SC 29708',
    service: 'regular', date: '2026-12-14', time: '14:00', duration: 120,
  },
  booking_correction: {}, booking_cancelled_by_user: {}, ask_preference: {}, ask_preference_again: {},
  done_booking: { name: 'John Smith', ...VISIT },
  no_upcoming_appointments: { name: 'John Smith' },
  show_appointments: { appointments: [{ ...VISIT, service: 'regular' }] },
  invalid_selection: {},
  confirm_cancel: VISIT, confirm_reschedule: VISIT, cancel_success: VISIT,
  cancel_error: {}, cancel_aborted: {}, reschedule_aborted: {}, reschedule_pick_date: {},
  ask_callback_time: {}, callback_need_phone: {}, callback_error: {},
  callback_scheduled: { name: 'John Smith', time: '14:00' },
  ask_pet_info: {}, pet_info_saved: {}, ask_allergy_info: {}, allergy_info_saved: {},
  ask_update_details: {}, info_updated: { fields: 'phone, address' },
  deflect_price: {}, guardrail: {}, goodbye: { name: 'John Smith' },
}

describe('every reply', () => {
  const rendered = Object.fromEntries(
    (Object.keys(SAMPLE) as ReplyKey[]).map(k => [k, (REPLIES[k] as (d: unknown) => string)(SAMPLE[k])]),
  )

  it('is never empty', () => {
    for (const [k, text] of Object.entries(rendered)) expect([k, text.trim().length > 0]).toEqual([k, true])
  })

  it('never states a price', () => {
    for (const [k, text] of Object.entries(rendered)) expect([k, /\$\d/.test(text)]).toEqual([k, false])
  })

  it('reads well (snapshot)', () => {
    expect(rendered).toMatchSnapshot()
  })
})
