import type { SupabaseClient } from '@supabase/supabase-js'
import { toTimestampBounds } from '@/lib/date-range'

export const LEAD_ORIGINS = ['lead_chat', 'chat_carol', 'website']

/** Percentage with one decimal; 0 when there are no leads. */
export function conversionRate(leads: number, converted: number): number {
  return leads === 0 ? 0 : Math.round((converted / leads) * 1000) / 10
}

/**
 * The one definition of conversion. Lead = `clientes` created in the range with a lead origin, plus `contact_leads` of the range.
 * Converted = a lead client with at least one non-cancelled appointment, or a form lead with status 'convertido'.
 * Throws on a Supabase error so the caller can show it.
 * `includeForms: false` + `origins` narrows it to one channel (the Carol page).
 */
// shortcut: chat leads and form leads are counted separately; dedupe by phone if the two lists start overlapping
export async function countLeadsAndConversions(
  supabase: SupabaseClient,
  range: { start: string; end: string },
  opts: { origins?: string[]; includeForms?: boolean } = {},
): Promise<{ leads: number; converted: number }> {
  const { from, to } = toTimestampBounds(range)
  const { origins = LEAD_ORIGINS, includeForms = true } = opts

  const { data: clients, error } = await supabase
    .from('clientes')
    .select('id, agendamentos(status)')
    .in('origem', origins)
    .gte('created_at', from)
    .lt('created_at', to)
  if (error) throw new Error(error.message)

  let leads = clients?.length ?? 0
  let converted = (clients ?? []).filter((c: any) =>
    (c.agendamentos ?? []).some((a: { status: string }) => a.status !== 'cancelado'),
  ).length

  if (includeForms) {
    const { data: forms, error: formsError } = await supabase
      .from('contact_leads')
      .select('status')
      .gte('created_at', from)
      .lt('created_at', to)
    if (formsError) throw new Error(formsError.message)
    leads += forms?.length ?? 0
    converted += (forms ?? []).filter((f: { status: string | null }) => f.status === 'convertido').length
  }

  return { leads, converted }
}

/** One item per day of the inclusive range, zero-filled; rows outside it are ignored. Steps on UTC-noon dates, so the local zone never matters. */
export function sumByDay(
  rows: { date: string; value: number }[],
  range: { start: string; end: string },
): { date: string; total: number }[] {
  const totals = new Map<string, number>()
  const end = Date.parse(`${range.end}T12:00:00Z`)
  for (let t = Date.parse(`${range.start}T12:00:00Z`); t <= end; t += 86400000) {
    totals.set(new Date(t).toISOString().slice(0, 10), 0)
  }
  for (const r of rows) if (totals.has(r.date)) totals.set(r.date, totals.get(r.date)! + r.value)
  return Array.from(totals, ([date, total]) => ({ date, total }))
}
