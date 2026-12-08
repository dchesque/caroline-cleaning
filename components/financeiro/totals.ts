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

/** Expense cards: every row counts in the total; pending is whatever is not paid. */
export function sumExpenses(rows: Row[]) {
    return {
        total: sumValor(rows),
        paid: sumValor(rows.filter(r => r.status === 'pago')),
        pending: sumValor(rows.filter(r => r.status !== 'pago')),
    }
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

/** Report totals: revenue is paid `receita` (the rule of `fetchRevenueTotal`), expenses are every `custo`. */
export function reportTotals(rows: Row[]) {
    const revenue = sumValor(rows.filter(r => r.tipo === 'receita' && r.status === 'pago'))
    const expenses = sumValor(rows.filter(r => r.tipo === 'custo'))
    const profit = Math.round((revenue - expenses) * 100) / 100
    return { revenue, expenses, profit, margin: revenue > 0 ? (profit / revenue) * 100 : 0 }
}

/** `reportTotals` for each month (`YYYY-MM`), by the row's `data` (a `YYYY-MM-DD` string). */
export function monthlyTotals(rows: Row[], months: string[]) {
    return months.map(month => ({ month, ...reportTotals(rows.filter(r => r.data?.slice(0, 7) === month)) }))
}
