import type { SupabaseClient } from '@supabase/supabase-js'
import { todayNY } from '@/lib/utils'
import { fetchAll } from '@/lib/supabase/fetch-all'

export type Period = 'today' | 'week' | 'month' | 'last_month' | 'quarter' | 'year' | 'last_30' | 'last_90'
  | 'last_7' | 'last_3_months' | 'last_6_months' | 'last_12_months'

const iso = (d: Date) => d.toISOString().slice(0, 10)

/** Inclusive YYYY-MM-DD range. Pure calendar arithmetic on UTC-noon dates, so it is the same in any zone. Week starts Sunday. */
export function getDateRange(period: Period, today: string = todayNY()): { start: string; end: string } {
  const [y, m, d] = today.split('-').map(Number)
  const at = (yy: number, mm: number, dd: number) => new Date(Date.UTC(yy, mm, dd, 12))
  switch (period) {
    case 'today':
      return { start: today, end: today }
    case 'week': {
      const dow = at(y, m - 1, d).getUTCDay()
      return { start: iso(at(y, m - 1, d - dow)), end: iso(at(y, m - 1, d - dow + 6)) }
    }
    case 'month':
      return { start: iso(at(y, m - 1, 1)), end: iso(at(y, m, 0)) }
    case 'last_month':
      return { start: iso(at(y, m - 2, 1)), end: iso(at(y, m - 1, 0)) }
    case 'quarter': {
      const q = Math.floor((m - 1) / 3) * 3
      return { start: iso(at(y, q, 1)), end: iso(at(y, q + 3, 0)) }
    }
    case 'year':
      return { start: `${y}-01-01`, end: `${y}-12-31` }
    case 'last_30':
      return { start: iso(at(y, m - 1, d - 29)), end: today }
    case 'last_7':
      return { start: iso(at(y, m - 1, d - 6)), end: today }
    case 'last_3_months':
    case 'last_6_months':
    case 'last_12_months': {
      const n = period === 'last_3_months' ? 3 : period === 'last_6_months' ? 6 : 12
      return { start: iso(at(y, m - n, 1)), end: iso(at(y, m, 0)) }
    }
    case 'last_90':
      return { start: iso(at(y, m - 1, d - 89)), end: today }
  }
}

/** NY midnight (as a UTC instant) that starts `day`. Use for timestamptz columns: `.gte(col, from).lt(col, to)`. */
function nyDayStart(day: string): string {
  for (const off of ['04', '05']) {
    const t = new Date(`${day}T${off}:00:00Z`)
    if (todayNY(t) === day && todayNY(new Date(t.getTime() - 1000)) !== day) return t.toISOString()
  }
  return `${day}T05:00:00.000Z`
}

/** Turn an inclusive range into [from, to) instants for a timestamptz column, so the last day is whole. */
export function toTimestampBounds({ start, end }: { start: string; end: string }): { from: string; to: string } {
  const [y, m, d] = end.split('-').map(Number)
  return { from: nyDayStart(start), to: nyDayStart(iso(new Date(Date.UTC(y, m - 1, d + 1, 12)))) }
}

/** Single revenue criterion for every screen: tipo receita, status pago, `data` inside the period. */
export async function fetchRevenueTotal(
  supabase: SupabaseClient,
  period: 'month' | 'last_month',
): Promise<{ total: number; error: string | null }> {
  const { start, end } = getDateRange(period)
  try {
    const rows = await fetchAll<{ valor: number }>((from, to) =>
      supabase
        .from('financeiro')
        .select('valor')
        .eq('tipo', 'receita')
        .eq('status', 'pago')
        .gte('data', start)
        .lte('data', end)
        .order('id')
        .range(from, to),
    )
    return { total: rows.reduce((acc, r) => acc + Number(r.valor), 0), error: null }
  } catch (e) {
    return { total: 0, error: e instanceof Error ? e.message : String(e) }
  }
}
