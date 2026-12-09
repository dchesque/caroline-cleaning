import { createClient } from '@/lib/supabase/server'
import { getDateRange, fetchRevenueTotal } from '@/lib/date-range'
import { FinanceiroContent } from '@/components/financeiro/financeiro-content'
import { fetchAll } from '@/lib/supabase/fetch-all'
import { sumValor, sumExpenses } from '@/components/financeiro/totals'

export default async function FinanceiroPage() {
    const supabase = await createClient()

    // Get financial summary
    const current = getDateRange('month')

    // The four reads start together; the revenue error is still the one thrown first, as when they ran one group after the other.
    const revenue = Promise.all([
        fetchRevenueTotal(supabase, 'month'),
        fetchRevenueTotal(supabase, 'last_month'),
    ])
    // Paged (one request stops at 1,000 rows); a failed read throws, like the revenue below, instead of showing $0.
    const others = Promise.all([
        // Current month costs; sumExpenses decides which ones count, the same as Despesas and Relatórios
        fetchAll<{ valor: number; status: string }>((from, to) =>
            supabase
                .from('financeiro')
                .select('valor, status')
                .eq('tipo', 'custo')
                .gte('data', current.start)
                .lte('data', current.end)
                .order('id')
                .range(from, to),
        ),
        // Pending payments, of any date
        fetchAll<{ valor: number }>((from, to) =>
            supabase
                .from('financeiro')
                .select('valor')
                .eq('tipo', 'receita')
                .eq('status', 'pendente')
                .order('id')
                .range(from, to),
        ),
    ])
    others.catch(() => {}) // handled by the await below; avoids an unhandled rejection when the revenue throws first

    const [cur, prev] = await revenue
    if (cur.error || prev.error) throw new Error(`Failed to load revenue: ${cur.error ?? prev.error}`)
    const [currentExpenses, pending] = await others

    const totalCurrentRevenue = cur.total
    const totalLastRevenue = prev.total
    const totalExpenses = sumExpenses(currentExpenses).total
    const totalPending = sumValor(pending)
    const profit = sumValor([{ valor: totalCurrentRevenue }, { valor: -totalExpenses }])

    const revenueChange = totalLastRevenue > 0
        ? ((totalCurrentRevenue - totalLastRevenue) / totalLastRevenue * 100).toFixed(1)
        : 0

    const stats = {
        totalCurrentRevenue,
        totalLastRevenue,
        totalExpenses,
        totalPending,
        profit,
        revenueChange
    }

    return <FinanceiroContent stats={stats} />
}
