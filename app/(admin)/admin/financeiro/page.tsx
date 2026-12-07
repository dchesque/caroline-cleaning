import { createClient } from '@/lib/supabase/server'
import { getDateRange } from '@/lib/date-range'
import { FinanceiroContent } from '@/components/financeiro/financeiro-content'

export default async function FinanceiroPage() {
    const supabase = await createClient()

    // Get financial summary
    const current = getDateRange('month')
    const last = getDateRange('last_month')

    // Current month revenue
    const { data: currentRevenue } = await supabase
        .from('financeiro')
        .select('valor')
        .eq('tipo', 'receita')
        .eq('status', 'pago')
        .gte('data', current.start)
        .lte('data', current.end)

    // Last month revenue
    const { data: lastRevenue } = await supabase
        .from('financeiro')
        .select('valor')
        .eq('tipo', 'receita')
        .eq('status', 'pago')
        .gte('data', last.start)
        .lte('data', last.end)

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

    const totalCurrentRevenue = currentRevenue?.reduce((acc, r) => acc + r.valor, 0) || 0
    const totalLastRevenue = lastRevenue?.reduce((acc, r) => acc + r.valor, 0) || 0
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
