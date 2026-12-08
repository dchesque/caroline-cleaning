import { ANY_TIME, REPLIES, formatDateLong, formatTime12, type ReplyKey } from '../replies'

describe('formatters', () => {
  it('formats dates and times', () => {
    expect(formatDateLong('2026-12-14')).toBe('Monday, December 14')
    expect(formatTime12('14:00')).toBe('2:00 PM')
    expect(formatTime12('09:30')).toBe('9:30 AM')
    expect(formatTime12('00:15')).toBe('12:15 AM')
    expect(formatTime12('12:00')).toBe('12:00 PM')
    expect(formatTime12('09:30:00')).toBe('9:30 AM')
  })

  it('formatTime12 returns an empty string for anything that is not a time', () => {
    for (const bad of ['2pm', '25:00', '14:75', '', 'noon', 'NaN:undefined']) expect(formatTime12(bad)).toBe('')
  })
})

describe('duration wording', () => {
  const line = (duration: number) => REPLIES.confirm_summary({
    name: null, phone: '7045551234', address: 'A', service: 'regular', date: '2026-12-14', time: '14:00', duration,
  }).split('\n')[1]
  it.each([
    [120, 'about 2 hours'], [140, 'about 2 hours 20 minutes'], [135, 'about 2 hours 15 minutes'],
    [45, 'about 45 minutes'], [60, 'about 1 hour'],
  ])('%i minutes', (mins, text) => expect(line(mins)).toBe(`• Service: Regular cleaning (${text})`))
  it.each([0, -30, NaN, Infinity, 0.2])('%p minutes: the duration is left out', mins =>
    expect(line(mins)).toBe('• Service: Regular cleaning'))
})

describe('details', () => {
  it('callback_scheduled: a time, or the customer words, never a bad time', () => {
    expect(REPLIES.callback_scheduled({ name: null, time: '14:00' })).toBe('Done! Someone from our team will call you around 2:00 PM.')
    expect(REPLIES.callback_scheduled({ name: null, time: '25:00' })).not.toMatch(/around/)
    expect(REPLIES.callback_scheduled({ name: null, time: 'after lunch' })).toContain('"after lunch"')
    // No time was given: none is quoted back as what the customer said
    expect(REPLIES.callback_scheduled({ name: 'John Smith', time: ANY_TIME })).toBe('Done, John! Someone from our team will call you back.')
  })
  it('zip_not_covered caps the list at 8', () => {
    const cities = Array.from({ length: 9 }, (_, i) => `City${i + 1} NC`)
    const text = REPLIES.zip_not_covered({ name: null, cities })
    expect(text).toContain('City8 NC, and nearby areas')
    expect(text).not.toContain('City9')
    expect(REPLIES.zip_not_covered({ name: null, cities: cities.slice(0, 2) })).toContain('City1 NC, City2 NC.')
  })
  it('a name with spaces around it is trimmed', () => {
    expect(REPLIES.greet_returning({ name: '  John Smith ' })).toBe('Hi, John, welcome back! How can I help you today?')
    expect(REPLIES.greet_returning({ name: '   ' })).toBe('Hi, welcome back! How can I help you today?')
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

  it('reschedule_done names both visits', () => {
    expect(REPLIES.reschedule_done({ old_date: '2026-12-14', old_time: '14:00', date: '2026-12-16', time: '10:00' })).toBe(
      'Done — I moved your visit from Monday, December 14 at 2:00 PM to Wednesday, December 16 at 10:00 AM.')
  })

  it('reschedule_aborted says the visit stays, and which one when it is known', () => {
    expect(REPLIES.reschedule_aborted({ date: '2026-12-14', time: '14:00' })).toBe(
      "Okay, I've kept your visit on Monday, December 14 at 2:00 PM as it is. Is there anything else I can help with?")
    expect(REPLIES.reschedule_aborted({})).toBe("Okay, I've kept your visit as it is. Is there anything else I can help with?")
  })

  it('reschedule_old_kept says the new visit is booked and never that the old one is gone', () => {
    const text = REPLIES.reschedule_old_kept({ date: '2026-12-16', time: '10:00' })
    expect(text).toContain('booked for Wednesday, December 16 at 10:00 AM')
    expect(text).not.toMatch(/moved|cancelled/)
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
  verify_code_sent: {}, verify_code_resent: {}, verify_ask_code: {}, verify_wrong_code: {}, verify_expired: {},
  verify_failed: {}, verify_unavailable: {},
  explain_first_visit: { name: 'John Smith' }, explain_first_visit_returning: { name: 'John Smith' },
  ask_visit_preferences: { name: 'John Smith' }, ask_address_again: {},
  ask_zip: { address: '123 Main St' },
  ask_phone_lookup: {}, ask_correct_phone: {}, callback_offer: {}, callback_offer_for: { item: 'ZIP code' },
  ask_callback_time_again: {}, availability_error: {}, need_zip: {}, need_zip_update: {}, zip_check_error: {},
  anything_else: {}, faq_fallback: {}, update_failed: {},
  zip_not_covered: { name: 'John Smith', cities: ['Charlotte NC', 'Fort Mill SC'] },
  confirm_address: { address: '123 Main St, Fort Mill, SC 29708' },
  ask_service_type: {},
  ask_addons: { addons: [{ name: 'Inside oven', description: 'Deep oven clean' }, { name: 'Inside fridge', description: null }], service_type: 'deep' },
  ask_date: {}, invalid_date: {}, date_is_sunday: {}, date_in_past: {},
  date_same_day: {}, date_too_far: { days: 90 }, date_weekday_mismatch: { date: '2026-12-10' },
  ask_time: { date: '2026-12-14', slots: ['10:00', '14:00'] },
  invalid_time: { slots: ['10:00', '14:00'] },
  time_not_available: { time: '15:00', slots: ['10:00', '14:00'] },
  need_address: {}, booking_error: {}, booking_limit: {},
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
  cancel_error: {}, cancel_not_found: {}, cancel_aborted: {}, reschedule_aborted: {}, reschedule_pick_date: {},
  reschedule_done: { old_date: '2026-12-14', old_time: '14:00', date: '2026-12-16', time: '10:00' },
  reschedule_old_kept: { date: '2026-12-16', time: '10:00' },
  ask_callback_time: {}, callback_need_phone: {}, callback_error: {},
  callback_scheduled: { name: 'John Smith', time: '14:00' },
  ask_pet_info: {}, pet_info_saved: {}, ask_allergy_info: {}, allergy_info_saved: {},
  info_noted: {}, ask_update_details: {}, info_updated: { saved: [{ label: 'name', value: 'Jane Roe' }, { label: 'address', value: '9 Oak Ave, Charlotte, NC 28202' }] },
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

  it('reads well with no name, empty lists and odd inputs (snapshot)', () => {
    expect({
      greet_no_name: REPLIES.greet_returning({ name: null }),
      done_booking_no_name: REPLIES.done_booking({ name: null, ...VISIT }),
      no_upcoming_no_name: REPLIES.no_upcoming_appointments({ name: null }),
      zip_no_cities: REPLIES.zip_not_covered({ name: null, cities: [] }),
      zip_many_cities: REPLIES.zip_not_covered({ name: 'John', cities: Array.from({ length: 10 }, (_, i) => `City${i + 1} NC`) }),
      summary_odd_duration: REPLIES.confirm_summary({ ...(SAMPLE.confirm_summary), duration: 140 }),
      summary_no_duration: REPLIES.confirm_summary({ ...(SAMPLE.confirm_summary), duration: 0 }),
      callback_free_text: REPLIES.callback_scheduled({ name: null, time: 'after lunch' }),
      info_updated_three: REPLIES.info_updated({
        saved: [{ label: 'name', value: 'Jane Roe' }, { label: 'address', value: '9 Oak Ave, Charlotte, NC 28202' }, { label: 'email', value: 'jane@example.com' }],
      }),
      info_updated_one: REPLIES.info_updated({ saved: [{ label: 'email', value: 'jane@example.com' }] }),
    }).toMatchSnapshot()
  })
})
