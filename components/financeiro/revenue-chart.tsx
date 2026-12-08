'use client'

import { useEffect, useState } from 'react'
import { createClient } from '@/lib/supabase/client'
import {
    BarChart,
    Bar,
    XAxis,
    YAxis,
    CartesianGrid,
    Tooltip,
    ResponsiveContainer
} from 'recharts'
import { format, parseISO } from 'date-fns'
import { toast } from 'sonner'
import { todayNY } from '@/lib/utils'
import { fetchAll } from '@/lib/supabase/fetch-all'
import { ptBR } from 'date-fns/locale'

export function RevenueChart() {
    const [data, setData] = useState<{ month: string; receita: number; despesa: number }[]>([])
    const [loadError, setLoadError] = useState<string | null>(null)
    const supabase = createClient()

    useEffect(() => {
        const fetchData = async () => {
            // Últimos 6 meses (o atual e 5 anteriores): uma consulta, agrupada por mês em memória.
            // financeiro.data é DATE: os 7 primeiros caracteres (YYYY-MM) são o mês.
            const [y, m] = todayNY().split('-').map(Number)
            const at = (offset: number) => new Date(Date.UTC(y, m - 1 + offset, 1, 12))
            const start = at(-5).toISOString().slice(0, 10)
            const end = new Date(at(1).getTime() - 86400000).toISOString().slice(0, 10)
            try {
                const rows = await fetchAll<{ valor: number; data: string; tipo: string; status: string }>((from, to) =>
                    supabase
                        .from('financeiro')
                        .select('valor, data, tipo, status')
                        .in('tipo', ['receita', 'custo']) // 'custo' é a despesa no schema
                        .gte('data', start)
                        .lte('data', end)
                        .order('id')
                        .range(from, to))
                const revenue = rows.filter(r => r.tipo === 'receita' && r.status === 'pago')
                const expenses = rows.filter(r => r.tipo === 'custo')
                const months = [-5, -4, -3, -2, -1, 0].map(offset => {
                    const d = at(offset)
                    const key = d.toISOString().slice(0, 7)
                    const sum = (list: typeof rows) => list.filter(r => r.data.slice(0, 7) === key).reduce((acc, r) => acc + Number(r.valor), 0)
                    return { month: format(parseISO(`${key}-01`), 'MMM', { locale: ptBR }), receita: sum(revenue), despesa: sum(expenses) }
                })
                setData(months)
            } catch (e) {
                const message = e instanceof Error ? e.message : String(e)
                toast.error(message)
                setLoadError(message)
            }
        }

        fetchData()
    }, [supabase])

    if (loadError) {
        return <div className="h-[300px] flex items-center justify-center text-destructive">{loadError}</div>
    }

    return (
        <ResponsiveContainer width="100%" height={300}>
            <BarChart data={data}>
                <CartesianGrid strokeDasharray="3 3" stroke="#E8E4E1" vertical={false} />
                <XAxis
                    dataKey="month"
                    stroke="#9A8478"
                    fontSize={12}
                    tickLine={false}
                    axisLine={false}
                />
                <YAxis
                    stroke="#9A8478"
                    fontSize={12}
                    tickFormatter={(value) => `$${value}`}
                    tickLine={false}
                    axisLine={false}
                />
                <Tooltip
                    cursor={{ fill: 'transparent' }}
                    formatter={(value) => [`$${Number(value).toFixed(2)}`, '']}
                    contentStyle={{
                        backgroundColor: 'white',
                        border: '1px solid #E8E4E1',
                        borderRadius: '8px',
                        boxShadow: '0 4px 6px -1px rgb(0 0 0 / 0.1)'
                    }}
                />
                <Bar
                    dataKey="receita"
                    fill="#C48B7F" // Brand primary
                    radius={[4, 4, 0, 0]}
                    name="Receita"
                    barSize={32}
                />
                <Bar
                    dataKey="despesa"
                    fill="#EAE0D5" // Brand border/muted
                    radius={[4, 4, 0, 0]}
                    name="Despesa"
                    barSize={32}
                />
            </BarChart>
        </ResponsiveContainer>
    )
}
