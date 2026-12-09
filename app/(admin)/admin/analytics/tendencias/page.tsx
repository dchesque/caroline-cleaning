// app/(admin)/admin/analytics/tendencias/page.tsx
'use client'

import { useState, useEffect } from 'react'
import Link from 'next/link'
import { createClient } from '@/lib/supabase/client'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from '@/components/ui/card'
import { ArrowLeft, AlertTriangle, Calendar, Zap, Loader2, type LucideIcon } from 'lucide-react'
import { KPICard } from '@/components/analytics/kpi-card'
import { PeriodSelector } from '@/components/analytics/period-selector'
import { toast } from 'sonner'
import { formatCurrency } from '@/lib/utils'
import {
    BarChart,
    Bar,
    XAxis,
    YAxis,
    CartesianGrid,
    Tooltip,
    ResponsiveContainer,
} from 'recharts'
import { format, parseISO } from 'date-fns'
import { getDateRange, type Period } from '@/lib/date-range'
import { LoadError } from '@/components/analytics/load-error'
import { fetchAll } from '@/lib/supabase/fetch-all'

const PERIOD_MAP: Record<string, Period> = {
    '7d': 'last_7',
    '30d': 'last_30',
    '90d': 'last_90',
    month: 'month',
    lastMonth: 'last_month',
    year: 'year',
}

type TendenciasData = {
    kpis: { atRisk?: number; bestDay: string }
    revenueByDay: { name: string; value: number }[]
    serviceTypes: { name: string; value: number }[]
    clientsAtRisk: { id: string; nome: string; ultimo_servico?: string | null; dias_inativo: number }[]
    insights: { text: string; icon: LucideIcon }[]
}

export default function TendenciasPage() {
    const [period, setPeriod] = useState('30d')
    const [isLoading, setIsLoading] = useState(true)
    const [loadError, setLoadError] = useState<string | null>(null)
    const [reloadKey, setReloadKey] = useState(0)
    const [data, setData] = useState<TendenciasData>({
        kpis: {
            bestDay: '',
        },
        revenueByDay: [],
        serviceTypes: [],
        clientsAtRisk: [],
        insights: [],
    })

    const supabase = createClient()

    useEffect(() => {
        let cancelled = false
        async function fetchData() {
            setIsLoading(true)
            setLoadError(null)

            // data is a DATE column: plain YYYY-MM-DD strings, both ends.
            const { start, end } = getDateRange(PERIOD_MAP[period] ?? 'last_30')

            // 2 e 3. Uma leitura paginada dos agendamentos do período serve o gráfico por dia da semana e o de tipos.
            let appointments: { valor_final: number | null; data: string; tipo: string }[] = []
            let appointmentsError: { message: string } | null = null
            try {
                appointments = await fetchAll((from, to) =>
                    supabase
                        .from('agendamentos')
                        .select('valor_final, data, tipo')
                        .neq('status', 'cancelado')
                        .gte('data', start)
                        .lte('data', end)
                        .order('id')
                        .range(from, to))
            } catch (e) {
                appointmentsError = { message: e instanceof Error ? e.message : String(e) }
            }

            const dayMap: Record<string, number> = {
                'Seg': 0, 'Ter': 0, 'Qua': 0, 'Qui': 0, 'Sex': 0, 'Sáb': 0, 'Dom': 0
            }
            const dayNames = ['Dom', 'Seg', 'Ter', 'Qua', 'Qui', 'Sex', 'Sáb']

            appointments.forEach(item => {
                const date = parseISO(item.data)
                const dayName = dayNames[date.getDay()]
                dayMap[dayName] = (dayMap[dayName] || 0) + Number(item.valor_final ?? 0)
            })

            const revenueByDayChart = Object.entries(dayMap).map(([name, value]) => ({ name, value }))
            const top = [...revenueByDayChart].sort((a, b) => b.value - a.value)[0]
            const bestDay = top && top.value > 0 ? top.name : '-'

            const serviceMap = new Map()
            appointments.forEach(s => {
                const type = s.tipo
                serviceMap.set(type, (serviceMap.get(type) || 0) + 1)
            })
            const serviceTypesChart = Array.from(serviceMap.entries()).map(([name, value]) => ({ name, value }))

            // 4. Clients At Risk (Not scheduled for 30+ days)
            const { data: inativos, count: atRiskCount, error: atRiskError } = await supabase
                .from('v_clientes_inativos')
                .select('*', { count: 'exact' })
                .limit(5)

            if (cancelled) return
            const failure = appointmentsError || atRiskError
            if (failure) {
                toast.error(failure.message)
                setLoadError(failure.message)
                setIsLoading(false)
                return
            }

            setData({
                kpis: {
                    atRisk: atRiskCount ?? 0,
                    bestDay,
                },
                revenueByDay: revenueByDayChart,
                serviceTypes: serviceTypesChart,
                clientsAtRisk: inativos || [],
                insights: [
                    { text: `${bestDay} é seu melhor dia (maior volume financeiro).`, icon: Zap },
                    { text: `${atRiskCount ?? 0} clientes não agendam há 30+ dias (risco de churn).`, icon: AlertTriangle },
                ],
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
                        <h1 className="font-heading text-h2 text-foreground">Tendências e Projeções</h1>
                        <p className="text-body text-muted-foreground">Insights baseados em dados históricos</p>
                    </div>
                </div>
                <PeriodSelector value={period} onChange={setPeriod} />
            </div>

            {/* KPI Cards */}
            <div className="grid sm:grid-cols-2 gap-4">
                <KPICard
                    title="Clientes em Risco"
                    value={data.kpis.atRisk ?? '-'}
                    subtitle="30+ dias sem agendar"
                    icon={AlertTriangle}
                    iconColor="text-destructive"
                    iconBgColor="bg-destructive/10"
                />
                <KPICard
                    title="Melhor Dia"
                    value={data.kpis.bestDay}
                    subtitle="Maior total de valor dos serviços"
                    icon={Calendar}
                    iconColor="text-info"
                    iconBgColor="bg-info/10"
                />
            </div>

            <div className="grid lg:grid-cols-2 gap-6">
                {/* Revenue by Day of Week */}
                <Card>
                    <CardHeader>
                        <CardTitle className="text-h4 font-heading">Receita por Dia da Semana</CardTitle>
                    </CardHeader>
                    <CardContent>
                        <div className="h-[250px]">
                            <ResponsiveContainer width="100%" height="100%">
                                <BarChart data={data.revenueByDay}>
                                    <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="#E8E4E1" />
                                    <XAxis dataKey="name" stroke="#9A8478" fontSize={12} tickLine={false} axisLine={false} />
                                    <YAxis stroke="#9A8478" fontSize={12} tickLine={false} axisLine={false} tickFormatter={(v) => `$${v}`} />
                                    <Tooltip
                                        contentStyle={{ border: 'none', borderRadius: '8px', boxShadow: '0 4px 12px rgba(0,0,0,0.1)' }}
                                        formatter={(v) => formatCurrency(v as number)}
                                    />
                                    <Bar dataKey="value" fill="#7B9EB8" radius={[4, 4, 0, 0]} />
                                </BarChart>
                            </ResponsiveContainer>
                        </div>
                    </CardContent>
                </Card>

                {/* Services by Type */}
                <Card>
                    <CardHeader>
                        <CardTitle className="text-h4 font-heading">Serviços por Tipo</CardTitle>
                    </CardHeader>
                    <CardContent>
                        <div className="h-[250px]">
                            <ResponsiveContainer width="100%" height="100%">
                                <BarChart data={data.serviceTypes} layout="vertical">
                                    <CartesianGrid strokeDasharray="3 3" horizontal={false} stroke="#E8E4E1" />
                                    <XAxis type="number" stroke="#9A8478" fontSize={12} hide />
                                    <YAxis dataKey="name" type="category" stroke="#9A8478" fontSize={12} width={100} tickLine={false} axisLine={false} />
                                    <Tooltip />
                                    <Bar dataKey="value" fill="#BE9982" radius={[0, 4, 4, 0]} />
                                </BarChart>
                            </ResponsiveContainer>
                        </div>
                    </CardContent>
                </Card>
            </div>

            <div className="grid lg:grid-cols-3 gap-6">
                {/* Automatic Insights */}
                <Card className="lg:col-span-1 border-primary/20 bg-primary/5">
                    <CardHeader>
                        <CardTitle className="text-h4 font-heading">Insights</CardTitle>
                    </CardHeader>
                    <CardContent>
                        <div className="space-y-4">
                            {data.insights.map((insight, i: number) => (
                                <div key={i} className="flex gap-3">
                                    <div className="p-2 bg-white rounded-lg border border-primary/10 shrink-0">
                                        <insight.icon className="w-4 h-4 text-primary" />
                                    </div>
                                    <p className="text-body-sm leading-tight text-foreground/80">{insight.text}</p>
                                </div>
                            ))}
                        </div>
                    </CardContent>
                </Card>

                {/* Clients at Risk Table */}
                <Card className="lg:col-span-2">
                    <CardHeader>
                        <CardTitle className="text-h4 font-heading">Clientes em Risco (Churn)</CardTitle>
                        <CardDescription>Clientes inativos há mais de 30 dias</CardDescription>
                    </CardHeader>
                    <CardContent>
                        <div className="overflow-x-auto">
                            <table className="w-full text-left border-collapse">
                                <thead>
                                    <tr className="border-b border-pampas text-caption text-muted-foreground uppercase tracking-wider">
                                        <th className="py-3 font-semibold">Cliente</th>
                                        <th className="py-3 font-semibold">Último Serviço</th>
                                        <th className="py-3 font-semibold text-right">Dias Inativo</th>
                                        <th className="py-3 font-semibold text-right">Ação</th>
                                    </tr>
                                </thead>
                                <tbody>
                                    {data.clientsAtRisk.map((client, i: number) => (
                                        <tr key={i} className="border-b border-pampas last:border-0 hover:bg-pampas/30">
                                            <td className="py-3 font-medium">{client.nome}</td>
                                            <td className="py-3 text-muted-foreground">
                                                {client.ultimo_servico ? format(parseISO(client.ultimo_servico), 'dd/MM/yyyy') : '-'}
                                            </td>
                                            <td className="py-3 text-right">
                                                <span className={`font-semibold ${client.dias_inativo > 60 ? 'text-destructive' : 'text-warning'}`}>
                                                    {client.dias_inativo} dias
                                                </span>
                                            </td>
                                            <td className="py-3 text-right">
                                                <Button variant="ghost" size="sm" className="text-primary h-7 text-xs" asChild>
                                                    <Link href={`/admin/clientes/${client.id}`}>Contatar</Link>
                                                </Button>
                                            </td>
                                        </tr>
                                    ))}
                                    {data.clientsAtRisk.length === 0 && (
                                        <tr>
                                            <td colSpan={4} className="py-8 text-center text-muted-foreground">
                                                Nenhum cliente em risco detectado.
                                            </td>
                                        </tr>
                                    )}
                                </tbody>
                            </table>
                        </div>
                    </CardContent>
                </Card>
            </div>
        </div>
    )
}
