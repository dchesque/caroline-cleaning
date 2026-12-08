// components/analytics/overview-chart.tsx
'use client'

import { useEffect, useState } from 'react'
import { createClient } from '@/lib/supabase/client'
import {
    AreaChart,
    Area,
    XAxis,
    YAxis,
    CartesianGrid,
    Tooltip,
    ResponsiveContainer,
    Legend
} from 'recharts'
import { format, parseISO } from 'date-fns'
import { toast } from 'sonner'
import { getDateRange } from '@/lib/date-range'
import { sumByDay } from '@/lib/analytics'
import { fetchAll } from '@/lib/supabase/fetch-all'

interface ChartData {
    date: string
    receita: number
    agendamentos: number
}

export function OverviewChart() {
    const [data, setData] = useState<ChartData[]>([])
    const [isLoading, setIsLoading] = useState(true)
    const [loadError, setLoadError] = useState<string | null>(null)
    const supabase = createClient()

    useEffect(() => {
        const fetchData = async () => {
            // Últimos 30 dias: duas consultas (receita e agendamentos), agrupadas por dia em memória.
            // Ambas as colunas `data` são DATE: o texto YYYY-MM-DD já é o dia.
            const range = getDateRange('last_30')
            try {
                const [revenue, appointments] = await Promise.all([
                    fetchAll<{ valor: number; data: string }>((from, to) =>
                        supabase
                            .from('financeiro')
                            .select('valor, data')
                            .eq('tipo', 'receita')
                            .eq('status', 'pago')
                            .gte('data', range.start)
                            .lte('data', range.end)
                            .order('id')
                            .range(from, to)),
                    fetchAll<{ data: string }>((from, to) =>
                        supabase
                            .from('agendamentos')
                            .select('data')
                            .gte('data', range.start)
                            .lte('data', range.end)
                            .not('status', 'eq', 'cancelado')
                            .order('id')
                            .range(from, to)),
                ])
                const receita = sumByDay(revenue.map(r => ({ date: r.data, value: Number(r.valor) })), range)
                const agendamentos = sumByDay(appointments.map(a => ({ date: a.data, value: 1 })), range)
                setData(receita.map((r, i) => ({
                    date: format(parseISO(r.date), 'dd/MM'),
                    receita: r.total,
                    agendamentos: agendamentos[i].total,
                })))
            } catch (e) {
                const message = e instanceof Error ? e.message : String(e)
                toast.error(message)
                setLoadError(message)
            }
            setIsLoading(false)
        }

        fetchData()
    }, []) // Removed dependency on supabase

    if (isLoading) {
        return <div className="h-[350px] flex items-center justify-center text-muted-foreground">Carregando...</div>
    }

    if (loadError) {
        return <div className="h-[350px] flex items-center justify-center text-destructive">{loadError}</div>
    }

    return (
        <ResponsiveContainer width="100%" height={350}>
            <AreaChart data={data}>
                <defs>
                    <linearGradient id="colorReceita" x1="0" y1="0" x2="0" y2="1">
                        <stop offset="5%" stopColor="#22c55e" stopOpacity={0.3} />
                        <stop offset="95%" stopColor="#22c55e" stopOpacity={0} />
                    </linearGradient>
                    <linearGradient id="colorAgendamentos" x1="0" y1="0" x2="0" y2="1">
                        <stop offset="5%" stopColor="#BE9982" stopOpacity={0.3} />
                        <stop offset="95%" stopColor="#BE9982" stopOpacity={0} />
                    </linearGradient>
                </defs>
                <CartesianGrid strokeDasharray="3 3" stroke="#E8E4E1" />
                <XAxis
                    dataKey="date"
                    stroke="#9A8478"
                    fontSize={12}
                    tickLine={false}
                    interval="preserveStartEnd"
                />
                <YAxis
                    yAxisId="left"
                    stroke="#9A8478"
                    fontSize={12}
                    tickFormatter={(value) => `$${value}`}
                    tickLine={false}
                />
                <YAxis
                    yAxisId="right"
                    orientation="right"
                    stroke="#9A8478"
                    fontSize={12}
                    tickLine={false}
                />
                <Tooltip
                    contentStyle={{
                        backgroundColor: 'white',
                        border: '1px solid #E8E4E1',
                        borderRadius: '8px',
                        boxShadow: '0 4px 6px -1px rgb(0 0 0 / 0.1)'
                    }}
                    formatter={(value: any, name: any) => [
                        name === 'receita' ? `$${Number(value).toFixed(2)}` : value,
                        name === 'receita' ? 'Receita' : 'Agendamentos'
                    ]}
                />
                <Legend />
                <Area
                    yAxisId="left"
                    type="monotone"
                    dataKey="receita"
                    stroke="#22c55e"
                    fillOpacity={1}
                    fill="url(#colorReceita)"
                    name="Receita"
                />
                <Area
                    yAxisId="right"
                    type="monotone"
                    dataKey="agendamentos"
                    stroke="#BE9982"
                    fillOpacity={1}
                    fill="url(#colorAgendamentos)"
                    name="Agendamentos"
                />
            </AreaChart>
        </ResponsiveContainer>
    )
}
