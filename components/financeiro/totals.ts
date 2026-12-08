/** Money sums of the finance screens. They add integer cents: float dollars drift (0.1 + 0.2 !== 0.3). */

type Valor = { valor: number | string }
type Row = Valor & { status?: string | null; tipo?: string | null; categoria?: string | null; data?: string }

const toCents = (v: number | string) => Math.round(Number(v) * 100)

export function sumValor(rows: Valor[]): number {
    return rows.reduce((acc, r) => acc + toCents(r.valor), 0) / 100
}

/** Revenue cards. Total = paid + pending: a cancelled or refunded row is not revenue. The average is over the same rows. */
export function sumRevenue(rows: Row[]) {
    const paidRows = rows.filter(r => r.status === 'pago')
    const pendingRows = rows.filter(r => r.status === 'pendente')
    const total = sumValor([...paidRows, ...pendingRows])
    const count = paidRows.length + pendingRows.length
    return {
        total,
        paid: sumValor(paidRows),
        pending: sumValor(pendingRows),
        average: count ? Math.round((total * 100) / count) / 100 : 0,
    }
}

/**
 * Expenses, one rule for every screen (Resumo, Despesas, Relatórios): a cost counts when it is paid.
 * `total` is that number; `pending` is shown apart and is not in it. A cancelled or refunded cost is in neither.
 */
export function sumExpenses(rows: Row[]) {
    const paid = sumValor(rows.filter(r => r.status === 'pago'))
    return { total: paid, paid, pending: sumValor(rows.filter(r => r.status === 'pendente')) }
}

/** One item per category, biggest first. */
export function sumByCategory(rows: Row[]): { name: string; value: number }[] {
    const groups = new Map<string, Row[]>()
    for (const r of rows) {
        const name = r.categoria ?? ''
        groups.set(name, [...(groups.get(name) ?? []), r])
    }
    return Array.from(groups, ([name, group]) => ({ name, value: sumValor(group) })).sort((a, b) => b.value - a.value)
}

/** The expenses card split by category: the same rows `sumExpenses` counts (paid `custo`). */
export function expensesByCategory(rows: Row[]) {
    return sumByCategory(rows.filter(r => r.tipo === 'custo' && r.status === 'pago'))
}

/** Totals of a period: revenue is paid `receita` (the rule of `fetchRevenueTotal`), expenses are `sumExpenses` of the `custo` rows. */
export function reportTotals(rows: Row[]) {
    const revenue = sumValor(rows.filter(r => r.tipo === 'receita' && r.status === 'pago'))
    const expenses = sumExpenses(rows.filter(r => r.tipo === 'custo')).total
    const profit = Math.round((revenue - expenses) * 100) / 100
    return { revenue, expenses, profit, margin: revenue > 0 ? (profit / revenue) * 100 : 0 }
}

/** `reportTotals` for each month (`YYYY-MM`), by the row's `data` (a `YYYY-MM-DD` string). */
export function monthlyTotals(rows: Row[], months: string[]) {
    return months.map(month => ({ month, ...reportTotals(rows.filter(r => r.data?.slice(0, 7) === month)) }))
}
