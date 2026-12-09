// app/(admin)/admin/analytics/carol/page.tsx
'use client'

import { useState, useEffect } from 'react'
import Link from 'next/link'
import { createClient } from '@/lib/supabase/client'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import {
    Select,
    SelectContent,
    SelectItem,
    SelectTrigger,
    SelectValue,
} from '@/components/ui/select'
import {
    ArrowLeft,
    MessageSquare,
    Zap,
    ThumbsUp,
    Bot,
    Users,
    Target,
    TrendingUp
} from 'lucide-react'
import {
    PieChart,
    Pie,
    Cell,
    LineChart,
    Line,
    XAxis,
    YAxis,
    CartesianGrid,
    Tooltip,
    ResponsiveContainer
} from 'recharts'
import { format, parseISO } from 'date-fns'
import { todayNY } from '@/lib/utils'
import { fetchAll } from '@/lib/supabase/fetch-all'
import { toast } from 'sonner'
import { LoadError } from '@/components/analytics/load-error'
import { getDateRange, toTimestampBounds, type Period } from '@/lib/date-range'
import { conversionRate, countLeadsAndConversions, sumByDay } from '@/lib/analytics'
import { useAdminI18n } from '@/lib/admin-i18n/context'

const COLORS = ['#BE9982', '#22c55e', '#f59e0b', '#3b82f6', '#ef4444']

const PERIOD_MAP: Record<string, Period> = { '7': 'last_7', '30': 'last_30', '90': 'last_90' }

interface CarolData {
    stats: Partial<Record<'totalMessages' | 'carolMessages' | 'uniqueSessions' | 'leadsGenerated' | 'appointmentsBooked' | 'avgMessagesPerSession' | 'conversionRate', number>>
    intentDistribution: { name: string; value: number }[]
    dailyActivity: { date: string; mensagens: number; sessoes: number }[]
}

export default function CarolPerformancePage() {
    const { t } = useAdminI18n()
    const analytics = t('analytics_carol')
    const common = t('common')

    const [period, setPeriod] = useState('30')
    const [data, setData] = useState<CarolData>({
        stats: {},
        intentDistribution: [],
        dailyActivity: [],
    })
    const [isLoading, setIsLoading] = useState(true)
    const [loadError, setLoadError] = useState<string | null>(null)
    const [reloadKey, setReloadKey] = useState(0)
    const supabase = createClient()

    useEffect(() => {
        let cancelled = false
        const fetchData = async () => {
            setIsLoading(true)
            setLoadError(null)
            // created_at is timestamptz: New York day bounds, end exclusive.
            const range = getDateRange(PERIOD_MAP[period] ?? 'last_30')
            const { from, to } = toTimestampBounds(range)
            // The six reads start together. A failed read gives its fallback and its message; the messages keep the order of the reads.
            const settle = <T,>(read: Promise<T>, fallback: T) =>
                read.then(v => [v, null] as const, (e: unknown) => [fallback, e instanceof Error ? e.message : String(e)] as const)
            const [
                { count: totalMessages, error: e1 },
                { count: carolMessages, error: e2 },
                [messageRows, eMessages],
                [chatLeads, eLeads],
                { count: appointmentsBooked, error: e4 },
                [sessionRows, eSessions],
            ] = await Promise.all([
                // Total de mensagens
                supabase
                    .from('mensagens_chat')
                    .select('id', { count: 'exact', head: true })
                    .gte('created_at', from)
                    .lt('created_at', to),
                // Mensagens da Carol
                supabase
                    .from('mensagens_chat')
                    .select('id', { count: 'exact', head: true })
                    .eq('role', 'assistant')
                    .gte('created_at', from)
                    .lt('created_at', to),
                // Mensagens do período (session_id, created_at, intent_detected): sessões únicas, intenções e atividade diária saem desta única leitura.
                settle(fetchAll<{ session_id: string; created_at: string; intent_detected: string | null }>((a, b) => supabase
                    .from('mensagens_chat')
                    .select('session_id, created_at, intent_detected')
                    .gte('created_at', from)
                    .lt('created_at', to)
                    .order('created_at')
                    .order('id')
                    .range(a, b)), []),
                // Leads do chat e quantos viraram visita (mesma definição das outras telas)
                settle(countLeadsAndConversions(supabase, range, { origins: ['chat_carol', 'lead_chat'], includeForms: false }), { leads: 0, converted: 0 }),
                // Agendamentos via chat
                supabase
                    .from('agendamentos')
                    .select('id', { count: 'exact', head: true })
                    .eq('origem', 'chat_carol')
                    .gte('created_at', from)
                    .lt('created_at', to),
                // Atividade diária: uma consulta de sessões; as mensagens são as da leitura acima.
                settle(fetchAll<{ created_at: string }>((a, b) => supabase
                    .from('chat_sessions')
                    .select('created_at')
                    .gte('created_at', from)
                    .lt('created_at', to)
                    .order('created_at')
                    .order('id')
                    .range(a, b)), []),
            ])

            const uniqueSessions = new Set(messageRows.map(s => s.session_id)).size

            // Intenções detectadas: vêm da mesma leitura de mensagens (linhas sem intenção são ignoradas)
            const intentMap = new Map()
            messageRows.filter(m => m.intent_detected !== null).forEach(i => {
                const intent = i.intent_detected || 'outros'
                intentMap.set(intent, (intentMap.get(intent) || 0) + 1)
            })

            const intentDistribution = Array.from(intentMap.entries())
                .map(([name, value]) => ({ name, value }))
                .sort((a, b) => b.value - a.value)
                .slice(0, 5)

            // created_at é timestamptz: cada linha cai no seu dia de Nova York. Dias futuros não aparecem.
            const shownRange = { start: range.start, end: range.end < todayNY() ? range.end : todayNY() }
            const perDay = (rows: { created_at: string }[]) =>
                sumByDay(rows.map(r => ({ date: todayNY(new Date(r.created_at)), value: 1 })), shownRange)
            const messagesPerDay = perDay(messageRows)
            const sessionsPerDay = perDay(sessionRows)
            const dailyActivity = messagesPerDay.map((m, i) => ({
                date: format(parseISO(m.date), 'dd/MM'),
                mensagens: m.total,
                sessoes: sessionsPerDay[i].total,
            }))

            // same order as when the reads ran one after the other
            const errors = [eMessages, eLeads, eSessions, ...[e1, e2, e4].map(e => e?.message ?? null)]
                .filter((e): e is string => e !== null)
            if (cancelled) return
            if (errors.length > 0) {
                toast.error(errors[0])
                setLoadError(errors[0])
                setIsLoading(false)
                return
            }

            // Calcular métricas
            const avgMessagesPerSession = uniqueSessions > 0
                ? (totalMessages || 0) / uniqueSessions
                : 0

            setData({
                stats: {
                    totalMessages: totalMessages || 0,
                    carolMessages: carolMessages || 0,
                    uniqueSessions,
                    leadsGenerated: chatLeads.leads,
                    appointmentsBooked: appointmentsBooked || 0,
                    avgMessagesPerSession,
                    conversionRate: conversionRate(chatLeads.leads, chatLeads.converted)
                },
                intentDistribution,
                dailyActivity
            })

            setIsLoading(false)
        }

        fetchData()
        return () => { cancelled = true }
    }, [period, reloadKey, supabase])

    if (loadError) return <LoadError message={loadError} onRetry={() => setReloadKey(k => k + 1)} />

    if (isLoading) {
        return <div className="h-[400px] flex items-center justify-center text-muted-foreground">{common.loading}</div>
    }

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
                        <h1 className="font-heading text-h2 text-foreground">{analytics.title}</h1>
                        <p className="text-body text-muted-foreground">
                            {analytics.subtitle}
                        </p>
                    </div>
                </div>
                <Select value={period} onValueChange={setPeriod}>
                    <SelectTrigger className="w-[180px]">
                        <SelectValue placeholder={analytics.period.label} />
                    </SelectTrigger>
                    <SelectContent>
                        <SelectItem value="7">{analytics.period.last7Days}</SelectItem>
                        <SelectItem value="30">{analytics.period.last30Days}</SelectItem>
                        <SelectItem value="90">{analytics.period.last90Days}</SelectItem>
                    </SelectContent>
                </Select>
            </div>

            {/* KPI Cards */}
            <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
                <Card>
                    <CardContent className="pt-6">
                        <div className="flex items-center gap-4">
                            <div className="p-3 bg-primary/10 rounded-lg">
                                <MessageSquare className="w-6 h-6 text-primary" />
                            </div>
                            <div>
                                <p className="text-caption text-muted-foreground">{analytics.stats.messages}</p>
                                <p className="text-h3 font-semibold">{data.stats.totalMessages}</p>
                            </div>
                        </div>
                    </CardContent>
                </Card>
                <Card>
                    <CardContent className="pt-6">
                        <div className="flex items-center gap-4">
                            <div className="p-3 bg-info/10 rounded-lg">
                                <Users className="w-6 h-6 text-info" />
                            </div>
                            <div>
                                <p className="text-caption text-muted-foreground">{analytics.stats.sessions}</p>
                                <p className="text-h3 font-semibold">{data.stats.uniqueSessions}</p>
                            </div>
                        </div>
                    </CardContent>
                </Card>
                <Card>
                    <CardContent className="pt-6">
                        <div className="flex items-center gap-4">
                            <div className="p-3 bg-success/10 rounded-lg">
                                <Target className="w-6 h-6 text-success" />
                            </div>
                            <div>
                                <p className="text-caption text-muted-foreground">{analytics.stats.leads}</p>
                                <p className="text-h3 font-semibold">{data.stats.leadsGenerated}</p>
                            </div>
                        </div>
                    </CardContent>
                </Card>
                <Card>
                    <CardContent className="pt-6">
                        <div className="flex items-center gap-4">
                            <div className="p-3 bg-warning/10 rounded-lg">
                                <TrendingUp className="w-6 h-6 text-warning" />
                            </div>
                            <div>
                                <p className="text-caption text-muted-foreground">{analytics.stats.conversion}</p>
                                <p className="text-h3 font-semibold">{data.stats.conversionRate?.toFixed(1)}%</p>
                            </div>
                        </div>
                    </CardContent>
                </Card>
            </div>

            {/* Charts Row */}
            <div className="grid lg:grid-cols-2 gap-6">
                {/* Daily Activity */}
                <Card>
                    <CardHeader>
                        <CardTitle className="text-h4">{analytics.charts.dailyActivity}</CardTitle>
                    </CardHeader>
                    <CardContent>
                        <ResponsiveContainer width="100%" height={300}>
                            <LineChart data={data.dailyActivity}>
                                <CartesianGrid strokeDasharray="3 3" stroke="#E8E4E1" vertical={false} />
                                <XAxis
                                    dataKey="date"
                                    stroke="#9A8478"
                                    fontSize={10}
                                    tickLine={false}
                                    axisLine={false}
                                    minTickGap={10}
                                />
                                <YAxis
                                    stroke="#9A8478"
                                    fontSize={10}
                                    tickLine={false}
                                    axisLine={false}
                                />
                                <Tooltip
                                    contentStyle={{
                                        backgroundColor: 'white',
                                        border: '1px solid #E8E4E1',
                                        borderRadius: '8px',
                                        fontSize: '12px'
                                    }}
                                />
                                <Line
                                    type="monotone"
                                    dataKey="mensagens"
                                    stroke="#BE9982"
                                    strokeWidth={2}
                                    name={analytics.stats.messages}
                                />
                                <Line
                                    type="monotone"
                                    dataKey="sessoes"
                                    stroke="#3b82f6"
                                    strokeWidth={2}
                                    name={analytics.stats.sessions}
                                />
                            </LineChart>
                        </ResponsiveContainer>
                    </CardContent>
                </Card>

                {/* Intent Distribution */}
                <Card>
                    <CardHeader>
                        <CardTitle className="text-h4">{analytics.charts.intentDistribution}</CardTitle>
                    </CardHeader>
                    <CardContent>
                        <ResponsiveContainer width="100%" height={300}>
                            <PieChart>
                                <Pie
                                    data={data.intentDistribution}
                                    cx="50%"
                                    cy="50%"
                                    labelLine={false}
                                    label={({ name, percent }: { name?: string; percent?: number }) => `${name || ''} (${((percent || 0) * 100).toFixed(0)}%)`}
                                    outerRadius={100}
                                    fill="#8884d8"
                                    dataKey="value"
                                >
                                    {data.intentDistribution.map((entry, index: number) => (
                                        <Cell key={`cell-${index}`} fill={COLORS[index % COLORS.length]} />
                                    ))}
                                </Pie>
                                <Tooltip />
                            </PieChart>
                        </ResponsiveContainer>
                    </CardContent>
                </Card>
            </div>

            {/* Performance Metrics */}
            <Card>
                <CardHeader>
                    <CardTitle className="text-h4">{analytics.performance}</CardTitle>
                </CardHeader>
                <CardContent>
                    <div className="grid sm:grid-cols-3 gap-6">
                        <div className="text-center p-4 bg-desert-storm rounded-lg">
                            <Bot className="w-8 h-8 text-primary mx-auto mb-2" />
                            <p className="text-h4 font-semibold">{data.stats.carolMessages}</p>
                            <p className="text-caption text-muted-foreground">{analytics.stats.carolResponses}</p>
                        </div>
                        <div className="text-center p-4 bg-desert-storm rounded-lg">
                            <Zap className="w-8 h-8 text-warning mx-auto mb-2" />
                            <p className="text-h4 font-semibold">{data.stats.avgMessagesPerSession?.toFixed(1)}</p>
                            <p className="text-caption text-muted-foreground">{analytics.stats.msgsPerSession}</p>
                        </div>
                        <div className="text-center p-4 bg-desert-storm rounded-lg">
                            <ThumbsUp className="w-8 h-8 text-success mx-auto mb-2" />
                            <p className="text-h4 font-semibold">{data.stats.appointmentsBooked}</p>
                            <p className="text-caption text-muted-foreground">{analytics.stats.appointments}</p>
                        </div>
                    </div>
                </CardContent>
            </Card>
        </div>
    )
}
