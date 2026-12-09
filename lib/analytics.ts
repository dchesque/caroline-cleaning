import type { SupabaseClient } from '@supabase/supabase-js'
import { toTimestampBounds } from '@/lib/date-range'
import { fetchAll } from '@/lib/supabase/fetch-all'

export const LEAD_ORIGINS = ['lead_chat', 'chat_carol', 'website']

/** Percentage with one decimal; 0 when there are no leads. */
export function conversionRate(leads: number, converted: number): number {
  return leads === 0 ? 0 : Math.round((converted / leads) * 1000) / 10
}

/**
 * The one definition of conversion. Lead = `clientes` (not archived) created in the range with a lead origin, plus `contact_leads` of the range.
 * One person is one lead: a client linked from any `contact_leads.cliente_id` is represented by the form row (at the form's date), not counted again.
 * Converted = a lead client with at least one non-cancelled appointment, or a form lead with status 'convertido'.
 * Throws on a Supabase error so the caller can show it.
 * `includeForms: false` + `origins` narrows it to one channel (the Carol page).
 */
// shortcut: people are matched only through contact_leads.cliente_id; a person who filled the form AND chatted without being linked counts twice, dedupe by phone if that shows up
export async function countLeadsAndConversions(
  supabase: SupabaseClient,
  range: { start: string; end: string },
  opts: { origins?: string[]; includeForms?: boolean } = {},
): Promise<{ leads: number; converted: number }> {
  const { from, to } = toTimestampBounds(range)
  const { origins = LEAD_ORIGINS, includeForms = true } = opts

  const clients = await fetchAll<{ id: string; agendamentos: { status: string }[] | null }>((a, b) =>
    supabase
      .from('clientes')
      .select('id, agendamentos(status)')
      .is('deleted_at', null)
      .in('origem', origins)
      .gte('created_at', from)
      .lt('created_at', to)
      .order('id')
      .range(a, b),
  )

  let linked = new Set<string>()
  let forms: { status: string | null }[] = []
  if (includeForms) {
    forms = await fetchAll<{ id: string; status: string | null }>((a, b) =>
      supabase.from('contact_leads').select('id, status').gte('created_at', from).lt('created_at', to).order('id').range(a, b),
    )
    // not limited to the period: the client row can be created after the form
    const links = await fetchAll<{ id: string; cliente_id: string }>((a, b) =>
      supabase.from('contact_leads').select('id, cliente_id').not('cliente_id', 'is', null).order('id').range(a, b),
    )
    linked = new Set(links.map(l => l.cliente_id))
  }

  const own = clients.filter(c => !linked.has(c.id))
  return {
    leads: own.length + forms.length,
    converted:
      own.filter(c => (c.agendamentos ?? []).some(a => a.status !== 'cancelado')).length +
      forms.filter(f => f.status === 'convertido').length,
  }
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
