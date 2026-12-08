import { createClient } from '@/lib/supabase/server'
import { getDateRange, fetchRevenueTotal } from '@/lib/date-range'
import { FinanceiroContent } from '@/components/financeiro/financeiro-content'

export default async function FinanceiroPage() {
    const supabase = await createClient()

    // Get financial summary
    const current = getDateRange('month')

    const [cur, prev] = await Promise.all([
        fetchRevenueTotal(supabase, 'month'),
        fetchRevenueTotal(supabase, 'last_month'),
    ])
    if (cur.error || prev.error) throw new Error(`Failed to load revenue: ${cur.error ?? prev.error}`)

    // Current month expenses
    const { data: currentExpenses } = await supabase
        .from('financeiro')
        .select('valor')
        .eq('tipo', 'custo')
        .eq('status', 'pago')
        .gte('data', current.start)
        .lte('data', current.end)

    // Pending payments
    const { data: pending } = await supabase
        .from('financeiro')
        .select('valor')
        .eq('tipo', 'receita')
        .eq('status', 'pendente')

    const totalCurrentRevenue = cur.total
    const totalLastRevenue = prev.total
    const totalExpenses = currentExpenses?.reduce((acc, r) => acc + r.valor, 0) || 0
    const totalPending = pending?.reduce((acc, r) => acc + r.valor, 0) || 0
    const profit = totalCurrentRevenue - totalExpenses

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
