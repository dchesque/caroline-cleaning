// app/(admin)/admin/analytics/conversao/page.tsx
'use client'

import { useState, useEffect } from 'react'
import Link from 'next/link'
import { createClient } from '@/lib/supabase/client'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from '@/components/ui/card'
import { ArrowLeft, Users, Target, UserMinus, Loader2 } from 'lucide-react'
import { KPICard } from '@/components/analytics/kpi-card'
import { PeriodSelector } from '@/components/analytics/period-selector'
import { ConversionFunnel, type FunnelStep } from '@/components/analytics/conversion-funnel'
import {
    LineChart,
    Line,
    XAxis,
    YAxis,
    CartesianGrid,
    Tooltip,
    ResponsiveContainer,
    PieChart,
    Pie,
    Cell,
    Legend,
} from 'recharts'
import { format, parseISO } from 'date-fns'
import { todayNY } from '@/lib/utils'
import { toast } from 'sonner'
import { LoadError } from '@/components/analytics/load-error'
import { getDateRange, toTimestampBounds, type Period } from '@/lib/date-range'
import { conversionRate, countLeadsAndConversions } from '@/lib/analytics'

const CHART_COLORS = ['#C48B7F', '#6B8E6B', '#C4A35A', '#7B9EB8', '#9B8BB8']

const PERIOD_MAP: Record<string, Period> = {
    '7d': 'last_7',
    '30d': 'last_30',
    '90d': 'last_90',
    month: 'month',
    lastMonth: 'last_month',
    year: 'year',
}

interface ConversaoData {
    kpis: { totalLeads: number; conversionRate: number; lostLeads: number }
    funnel: FunnelStep[]
    dailyConversions: { date: string; value: number }[]
    bySource: { name: string; value: number }[]
}

export default function ConversaoPage() {
    const [period, setPeriod] = useState('30d')
    const [isLoading, setIsLoading] = useState(true)
    const [loadError, setLoadError] = useState<string | null>(null)
    const [reloadKey, setReloadKey] = useState(0)
    const [data, setData] = useState<ConversaoData>({
        kpis: {
            totalLeads: 0,
            conversionRate: 0,
            lostLeads: 0,
        },
        funnel: [],
        dailyConversions: [],
        bySource: [],
    })

    const supabase = createClient()

    useEffect(() => {
        let cancelled = false
        async function fetchData() {
            setIsLoading(true)
            setLoadError(null)

            // created_at is timestamptz: New York day bounds, end exclusive.
            const range = getDateRange(PERIOD_MAP[period] ?? 'last_30')
            const { from, to } = toTimestampBounds(range)

            // 1. Fetch Funnel Data
            // Visitantes (chat sessions)
            const { count: sessionsCount, error: e1 } = await supabase
                .from('chat_sessions')
                .select('*', { count: 'exact', head: true })
                .gte('created_at', from)
                .lt('created_at', to)

            // Leads e convertidos: a definição única de lib/analytics
            let lead = { leads: 0, converted: 0 }
            let leadError: string | null = null
            try {
                lead = await countLeadsAndConversions(supabase, range)
            } catch (e) {
                leadError = e instanceof Error ? e.message : String(e)
            }

            // Agendamentos
            const { count: appointmentsCount, error: e2 } = await supabase
                .from('agendamentos')
                .select('*', { count: 'exact', head: true })
                .gte('created_at', from)
                .lt('created_at', to)

            // 2. Fetch Daily Conversions
            const { data: dailyData, error: e3 } = await supabase
                .from('clientes')
                .select('created_at')
                .eq('status', 'ativo')
                .is('deleted_at', null)
                .gte('created_at', from)
                .lt('created_at', to)

            const dailyMap = new Map()
            // One bar per New York day of the selected range (up to today).
            const lastDay = range.end < todayNY() ? range.end : todayNY()
            for (let t = Date.parse(`${range.start}T12:00:00Z`); t <= Date.parse(`${lastDay}T12:00:00Z`); t += 86400000) {
                dailyMap.set(new Date(t).toISOString().slice(0, 10), 0)
            }

            dailyData?.forEach((d) => {
                const date = todayNY(new Date(d.created_at))
                if (dailyMap.has(date)) {
                    dailyMap.set(date, (dailyMap.get(date) || 0) + 1)
                }
            })

            const dailyChartData = Array.from(dailyMap.entries())
                .map(([date, value]) => ({ date: format(parseISO(date), 'dd/MM'), value }))

            // 3. Fetch Source Distribution
            const { data: sourceData, error: e4 } = await supabase
                .from('clientes')
                .select('origem')
                .is('deleted_at', null)
                .gte('created_at', from)
                .lt('created_at', to)

            const sourceMap = new Map()
            sourceData?.forEach((d) => {
                const source = d.origem || 'Não informado'
                sourceMap.set(source, (sourceMap.get(source) || 0) + 1)
            })

            const bySourceChartData = Array.from(sourceMap.entries()).map(([name, value]) => ({
                name,
                value,
            }))

            // 4. Lost Leads
            const { count: lostCount, error: e5 } = await supabase
                .from('contact_leads')
                .select('*', { count: 'exact', head: true })
                .eq('status', 'descartado')
                .gte('created_at', from)
                .lt('created_at', to)

            if (cancelled) return
            const failure = leadError || [e1, e2, e3, e4, e5].find(e => e)?.message
            if (failure) {
                toast.error(failure)
                setLoadError(failure)
                setIsLoading(false)
                return
            }

            setData({
                kpis: {
                    totalLeads: lead.leads,
                    conversionRate: conversionRate(lead.leads, lead.converted),
                    lostLeads: lostCount || 0,
                },
                funnel: [
                    { label: 'Visitantes', value: sessionsCount || 0, percentage: 100, color: '#C48B7F' },
                    { label: 'Leads Capturados', value: lead.leads, percentage: sessionsCount ? lead.leads / sessionsCount * 100 : 0, color: '#BE9982' },
                    { label: 'Agendou Visita', value: appointmentsCount || 0, percentage: sessionsCount ? (appointmentsCount || 0) / sessionsCount * 100 : 0, color: '#C4A35A' },
                    { label: 'Cliente Convertido', value: lead.converted, percentage: sessionsCount ? lead.converted / sessionsCount * 100 : 0, color: '#22c55e' },
                ],
                dailyConversions: dailyChartData,
                bySource: bySourceChartData,
            })
            setIsLoading(false)
        }

        fetchData()
        return () => { cancelled = true }
    }, [period, supabase, reloadKey])

    if (loadError) return <LoadError message={loadError} onRetry={() => setReloadKey(k => k + 1)} />

    if (isLoading) return <div className="flex items-center justify-center min-h-[400px]"><Loader2 className="w-8 h-8 animate-spin text-brandy-rose-600" /></div>

    return (
        <div className="space-y-6">
            {/* Header */}
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                <div className="flex items-center gap-4">
                    <Button variant="ghost" size="icon" asChild>
                        <Link href="/admin/analytics">
                            <ArrowLeft className="w-5 h-5" />
                        </Link>
                    </Button>
                    <div>
                        <h1 className="font-heading text-h2 text-foreground">Análise de Conversão</h1>
                        <p className="text-body text-muted-foreground">Acompanhe seu funil de vendas e origens</p>
                    </div>
                </div>
                <PeriodSelector value={period} onChange={setPeriod} />
            </div>

            {/* KPI Cards */}
            <div className="grid sm:grid-cols-3 gap-4">
                <KPICard
                    title="Total de Leads"
                    value={data.kpis.totalLeads}
                    icon={Users}
                    iconColor="text-info"
                    iconBgColor="bg-info/10"
                />
                <KPICard
                    title="Taxa de Conversão"
                    value={`${data.kpis.conversionRate.toFixed(1)}%`}
                    icon={Target}
                    iconColor="text-success"
                    iconBgColor="bg-success/10"
                />
                <KPICard
                    title="Leads Perdidos"
                    value={data.kpis.lostLeads}
                    icon={UserMinus}
                    iconColor="text-destructive"
                    iconBgColor="bg-destructive/10"
                />
            </div>

            <div className="grid lg:grid-cols-3 gap-6">
                {/* Funnel */}
                <Card className="lg:col-span-1">
                    <CardHeader>
                        <CardTitle className="text-h4 font-heading">Funil de Conversão</CardTitle>
                        <CardDescription>Eficiência em cada etapa do processo</CardDescription>
                    </CardHeader>
                    <CardContent>
                        <ConversionFunnel steps={data.funnel} />
                    </CardContent>
                </Card>

                {/* Daily Conversions Chart */}
                <Card className="lg:col-span-2">
                    <CardHeader>
                        <CardTitle className="text-h4 font-heading">Novos Clientes Ativos por Dia</CardTitle>
                        <CardDescription>Evolução de novos clientes ativos</CardDescription>
                    </CardHeader>
                    <CardContent>
                        <div className="h-[300px]">
                            {isLoading ? (
                                <div className="h-full w-full bg-pampas animate-pulse rounded-lg" />
                            ) : (
                                <ResponsiveContainer width="100%" height="100%">
                                    <LineChart data={data.dailyConversions}>
                                        <CartesianGrid strokeDasharray="3 3" stroke="#E8E4E1" />
                                        <XAxis dataKey="date" stroke="#9A8478" fontSize={12} />
                                        <YAxis stroke="#9A8478" fontSize={12} />
                                        <Tooltip
                                            contentStyle={{
                                                backgroundColor: 'white',
                                                border: '1px solid #E8E4E1',
                                                borderRadius: '8px'
                                            }}
                                        />
                                        <Line
                                            type="monotone"
                                            dataKey="value"
                                            stroke="#C48B7F"
                                            strokeWidth={3}
                                            dot={{ r: 4, fill: '#C48B7F', strokeWidth: 2, stroke: '#fff' }}
                                            activeDot={{ r: 6 }}
                                            name="Clientes ativos"
                                        />
                                    </LineChart>
                                </ResponsiveContainer>
                            )}
                        </div>
                    </CardContent>
                </Card>
            </div>

            <div className="grid lg:grid-cols-3 gap-6">
                {/* Table - Leads por Origem */}
                <Card className="lg:col-span-2">
                    <CardHeader>
                        <CardTitle className="text-h4 font-heading">Leads por Origem</CardTitle>
                        <CardDescription>Desempenho por canal de aquisição</CardDescription>
                    </CardHeader>
                    <CardContent>
                        <div className="overflow-x-auto">
                            <table className="w-full text-left border-collapse">
                                <thead>
                                    <tr className="border-b border-pampas">
                                        <th className="py-3 font-medium text-muted-foreground">Origem</th>
                                        <th className="py-3 font-medium text-muted-foreground text-right">Quantidade</th>
                                        <th className="py-3 font-medium text-muted-foreground text-right">Participação</th>
                                    </tr>
                                </thead>
                                <tbody>
                                    {data.bySource.map((item, idx: number) => {
                                        const total = data.bySource.reduce((acc: number, curr) => acc + curr.value, 0)
                                        const percentage = total > 0 ? (item.value / total * 100) : 0
                                        return (
                                            <tr key={idx} className="border-b border-pampas last:border-0">
                                                <td className="py-3 font-medium">{item.name}</td>
                                                <td className="py-3 text-right">{item.value}</td>
                                                <td className="py-3 text-right">
                                                    <span className="inline-flex items-center px-2 py-1 rounded-full text-xs font-medium bg-secondary/10 text-secondary">
                                                        {percentage.toFixed(1)}%
                                                    </span>
                                                </td>
                                            </tr>
                                        )
                                    })}
                                    {data.bySource.length === 0 && (
                                        <tr>
                                            <td colSpan={3} className="py-8 text-center text-muted-foreground">
                                                Nenhum dado encontrado para o período.
                                            </td>
                                        </tr>
                                    )}
                                </tbody>
                            </table>
                        </div>
                    </CardContent>
                </Card>

                {/* Pie Chart - Origem */}
                <Card className="lg:col-span-1">
                    <CardHeader>
                        <CardTitle className="text-h4 font-heading">Distribuição por Canal</CardTitle>
                    </CardHeader>
                    <CardContent>
                        <div className="h-[300px]">
                            {isLoading ? (
                                <div className="h-full w-full bg-pampas animate-pulse rounded-lg" />
                            ) : (
                                <ResponsiveContainer width="100%" height="100%">
                                    <PieChart>
                                        <Pie
                                            data={data.bySource}
                                            cx="50%"
                                            cy="50%"
                                            innerRadius={60}
                                            outerRadius={80}
                                            paddingAngle={5}
                                            dataKey="value"
                                        >
                                            {data.bySource.map((entry, index: number) => (
                                                <Cell key={`cell-${index}`} fill={CHART_COLORS[index % CHART_COLORS.length]} />
                                            ))}
                                        </Pie>
                                        <Tooltip />
                                        <Legend />
                                    </PieChart>
                                </ResponsiveContainer>
                            )}
                        </div>
                    </CardContent>
                </Card>
            </div>
        </div>
    )
}
