import { sumValor, sumRevenue, sumExpenses, sumByCategory, expensesByCategory, reportTotals, monthlyTotals } from '../totals'
import { getDateRange } from '@/lib/date-range'

describe('finance totals', () => {
    it('sums in cents, with no float drift', () => {
        expect(sumValor([{ valor: 0.1 }, { valor: 0.2 }])).toBe(0.3)
        expect(sumValor([{ valor: '19.99' }, { valor: 0.01 }])).toBe(20)
        expect(sumValor([])).toBe(0)
    })

    it('revenue total leaves cancelled and refunded rows out (05 #2)', () => {
        const rows = [
            { valor: 600, status: 'pago' },
            { valor: 400, status: 'pago' },
            { valor: 200, status: 'pendente' },
            { valor: 300, status: 'reembolsado' },
            { valor: 150, status: 'cancelado' },
        ]
        expect(sumRevenue(rows)).toEqual({ total: 1200, paid: 1000, pending: 200, average: 400 })
        expect(sumRevenue([{ valor: 300, status: 'reembolsado' }])).toEqual({ total: 0, paid: 0, pending: 0, average: 0 })
    })

    it('expenses: the total is the paid rows; pending is apart', () => {
        expect(sumExpenses([
            { valor: 10.1, status: 'pago' }, { valor: 20.2, status: 'pago' }, { valor: 5, status: 'pendente' },
            { valor: 40, status: 'cancelado' }, { valor: 60, status: 'reembolsado' },
        ]))
            .toEqual({ total: 30.3, paid: 30.3, pending: 5 })
    })

    it('one rule on every screen: Resumo and Despesas (sumExpenses) and Relatórios (reportTotals, monthlyTotals) give the same expenses', () => {
        // today 2026-12-08: a paid $500 expense dated the 15th, and a cost not paid yet
        const month = [
            { valor: 500, tipo: 'custo', status: 'pago', data: '2026-12-15', categoria: 'Produtos' },
            { valor: 80, tipo: 'custo', status: 'pendente', data: '2026-12-03', categoria: 'Gas' },
            { valor: 900, tipo: 'receita', status: 'pago', data: '2026-12-20' },
        ]
        const costs = month.filter(r => r.tipo === 'custo')
        expect(sumExpenses(costs).total).toBe(500)
        expect(reportTotals(month).expenses).toBe(500)
        expect(reportTotals(month).profit).toBe(400)
        // the Resumo chart bar and the Relatórios line are monthlyTotals; the category charts are expensesByCategory
        expect(monthlyTotals(month, ['2026-11', '2026-12']).map(m => [m.revenue, m.expenses])).toEqual([[0, 0], [900, 500]])
        expect(expensesByCategory(month)).toEqual([{ name: 'Produtos', value: 500 }])
        // and every screen reads the whole period, never cut at today
        expect(getDateRange('month', '2026-12-08')).toEqual({ start: '2026-12-01', end: '2026-12-31' })
        expect(getDateRange('year', '2026-12-08').end).toBe('2026-12-31')
    })

    it('groups by category, biggest first', () => {
        expect(sumByCategory([
            { valor: 5, categoria: 'Gas' },
            { valor: 0.1, categoria: 'Produtos' },
            { valor: 0.2, categoria: 'Produtos' },
            { valor: 7, categoria: 'Gas' },
        ])).toEqual([{ name: 'Gas', value: 12 }, { name: 'Produtos', value: 0.3 }])
    })

    it('report: only paid revenue, every cost', () => {
        const rows = [
            { valor: 1000, tipo: 'receita', status: 'pago', data: '2026-11-30' },
            { valor: 500, tipo: 'receita', status: 'pendente', data: '2026-12-01' },
            { valor: 200, tipo: 'receita', status: 'pago', data: '2026-12-08' },
            { valor: 250, tipo: 'custo', status: 'pago', data: '2026-12-02' },
            { valor: 70, tipo: 'custo', status: 'pendente', data: '2026-12-03' },
        ]
        expect(reportTotals(rows)).toEqual({ revenue: 1200, expenses: 250, profit: 950, margin: (950 / 1200) * 100 })
        expect(reportTotals([]).margin).toBe(0)
        expect(monthlyTotals(rows, ['2026-11', '2026-12']).map(m => [m.month, m.revenue, m.expenses, m.profit]))
            .toEqual([['2026-11', 1000, 0, 1000], ['2026-12', 200, 250, -50]])
    })
})
