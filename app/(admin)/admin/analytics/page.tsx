'use client'

import { Suspense, useState, useEffect, useCallback } from 'react'
import Link from 'next/link'
import { createClient } from '@/lib/supabase/client'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { Button } from '@/components/ui/button'
import { Skeleton } from '@/components/ui/skeleton'
import {
    TrendingUp,
    Users,
    Calendar,
    DollarSign,
    MessageSquare,
    MessageSquareText,
    ArrowUpRight,
    ArrowDownRight,
    RefreshCw,
    Zap,
    Loader2
} from 'lucide-react'
import { formatCurrency } from '@/lib/utils'
import { toast } from 'sonner'
import { getDateRange, toTimestampBounds, fetchRevenueTotal } from '@/lib/date-range'
import { conversionRate, countLeadsAndConversions } from '@/lib/analytics'
import { OverviewChart } from '@/components/analytics/overview-chart'
import { ConversionFunnel, type FunnelStep } from '@/components/analytics/conversion-funnel'
import { RecentActivity } from '@/components/analytics/recent-activity'
import { TopMetrics } from '@/components/analytics/top-metrics'
import { useAdminI18n } from '@/lib/admin-i18n/context'

interface AnalyticsData {
    revenue: { current: number; change: number | null }
    clients: { new: number; change: number | null }
    appointments: { total: number; change: number | null }
    chat: { sessions: number; leads: number; conversions: number; conversionRate: number }
    funnel: FunnelStep[]
}

export default function AnalyticsPage() {
    const { t } = useAdminI18n()
    const analyticsT = t('analytics')
    const financeT = t('finance')
    const clientsT = t('clients')
    const [isLoading, setIsLoading] = useState(true)
    const [analytics, setAnalytics] = useState<AnalyticsData | null>(null)
    const [loadError, setLoadError] = useState<string | null>(null)
    const supabase = createClient()

    const fetchData = useCallback(async () => {
        setIsLoading(true)
        const thisMonth = getDateRange('month')
        const lastMonth = getDateRange('last_month')
        // DATE columns (financeiro.data, agendamentos.data) take the day strings; timestamptz columns (created_at) take New York instants, end exclusive.
        const thisTs = toTimestampBounds(thisMonth)
        const lastTs = toTimestampBounds(lastMonth)

        const [currentRevenue, lastRevenue] = await Promise.all([
            fetchRevenueTotal(supabase, 'month'),
            fetchRevenueTotal(supabase, 'last_month'),
        ])

        // Novos clientes este mês
        const newClientsRes = await supabase
            .from('clientes')
            .select('*', { count: 'exact', head: true })
            .is('deleted_at', null)
            .gte('created_at', thisTs.from)
            .lt('created_at', thisTs.to)

        // Novos clientes mês passado
        const lastNewClientsRes = await supabase
            .from('clientes')
            .select('*', { count: 'exact', head: true })
            .is('deleted_at', null)
            .gte('created_at', lastTs.from)
            .lt('created_at', lastTs.to)

        // Agendamentos este mês
        const appointmentsRes = await supabase
            .from('agendamentos')
            .select('*', { count: 'exact', head: true })
            .gte('data', thisMonth.start)
            .lte('data', thisMonth.end)
            .not('status', 'eq', 'cancelado')

        // Agendamentos mês passado
        const lastAppointmentsRes = await supabase
            .from('agendamentos')
            .select('*', { count: 'exact', head: true })
            .gte('data', lastMonth.start)
            .lte('data', lastMonth.end)
            .not('status', 'eq', 'cancelado')

        // Conversas do chat este mês
        const chatSessionsRes = await supabase
            .from('chat_sessions')
            .select('*', { count: 'exact', head: true })
            .gte('created_at', thisTs.from)
            .lt('created_at', thisTs.to)

        let lead = { leads: 0, converted: 0 }
        let leadError: string | null = null
        try {
            lead = await countLeadsAndConversions(supabase, thisMonth)
        } catch (e) {
            leadError = e instanceof Error ? e.message : String(e)
        }

        const failure = currentRevenue.error || lastRevenue.error || leadError
            || [newClientsRes, lastNewClientsRes, appointmentsRes, lastAppointmentsRes, chatSessionsRes].find(r => r.error)?.error?.message
        if (failure) {
            toast.error(failure)
            setLoadError(failure)
            setIsLoading(false)
            return
        }
        setLoadError(null)
        const newClients = newClientsRes.count, lastNewClients = lastNewClientsRes.count
        const appointments = appointmentsRes.count, lastAppointments = lastAppointmentsRes.count
        const chatSessions = chatSessionsRes.count

        // Calcular totais e variações
        const totalCurrentRevenue = currentRevenue.total
        const totalLastRevenue = lastRevenue.total

        const revenueChange = totalLastRevenue > 0
            ? ((totalCurrentRevenue - totalLastRevenue) / totalLastRevenue * 100)
            : null

        const clientsChange = (lastNewClients || 0) > 0
            ? (((newClients || 0) - (lastNewClients || 0)) / (lastNewClients || 1) * 100)
            : null

        const appointmentsChange = (lastAppointments || 0) > 0
            ? (((appointments || 0) - (lastAppointments || 0)) / (lastAppointments || 1) * 100)
            : null

        setAnalytics({
            revenue: {
                current: totalCurrentRevenue,
                change: revenueChange
            },
            clients: {
                new: newClients || 0,
                change: clientsChange
            },
            appointments: {
                total: appointments || 0,
                change: appointmentsChange
            },
            chat: {
                sessions: chatSessions || 0,
                conversions: lead.converted,
                leads: lead.leads,
                conversionRate: conversionRate(lead.leads, lead.converted)
            },
            funnel: [
                { label: analyticsT.funnelSteps.visitors, value: chatSessions || 0, percentage: 100, color: '#C48B7F' },
                { label: analyticsT.funnelSteps.leads, value: lead.leads, percentage: chatSessions ? lead.leads / chatSessions * 100 : 0, color: '#BE9982' },
                { label: analyticsT.funnelSteps.appointments, value: appointments || 0, percentage: chatSessions ? (appointments || 0) / chatSessions * 100 : 0, color: '#C4A35A' },
                { label: analyticsT.funnelSteps.converted, value: lead.converted, percentage: chatSessions ? lead.converted / chatSessions * 100 : 0, color: '#22c55e' },
            ]
        })
        setIsLoading(false)
    // eslint-disable-next-line react-hooks/exhaustive-deps -- loads on mount only: a language switch must not refetch (it would discard unsaved edits / reset the view)
    }, [supabase])

    useEffect(() => {
        fetchData()
    }, [fetchData])

    if (loadError && !isLoading) {
        return (
            <div className="flex flex-col items-center justify-center gap-3 min-h-[400px]">
                <p className="text-destructive">{loadError}</p>
                <Button variant="outline" size="sm" onClick={fetchData}>{analyticsT.update}</Button>
            </div>
        )
    }

    if (isLoading || !analytics) {
        return (
            <div className="flex items-center justify-center min-h-[400px]">
                <Loader2 className="w-8 h-8 animate-spin text-brandy-rose-600" />
            </div>
        )
    }

    return (
        <div className="space-y-6">
            {/* Header */}
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                <div>
                    <h1 className="font-heading text-h2 text-foreground">{analyticsT.title}</h1>
                    <p className="text-body text-muted-foreground">
                        {analyticsT.subtitle}
                    </p>
                </div>
                <div className="flex gap-2">
                    <Button variant="outline" size="sm" className="gap-2" onClick={fetchData}>
                        <RefreshCw className="w-4 h-4" />
                        {analyticsT.update}
                    </Button>
                </div>
            </div>

            {/* KPI Cards */}
            <div className="grid sm:grid-cols-2 lg:grid-cols-4 gap-4">
                {/* Revenue */}
                <Card>
                    <CardContent className="pt-6">
                        <div className="flex items-center justify-between">
                            <div>
                                <p className="text-caption text-muted-foreground">{analyticsT.revenueMth}</p>
                                <p className="text-h3 font-semibold">{formatCurrency(analytics.revenue.current)}</p>
                                {analytics.revenue.change !== null && (
                                    <div className="flex items-center gap-1 mt-1">
                                        {analytics.revenue.change >= 0 ? (
                                            <ArrowUpRight className="w-4 h-4 text-success" />
                                        ) : (
                                            <ArrowDownRight className="w-4 h-4 text-destructive" />
                                        )}
                                        <span className={`text-caption ${analytics.revenue.change >= 0 ? 'text-success' : 'text-destructive'}`}>
                                            {Math.abs(analytics.revenue.change).toFixed(1)}% {analyticsT.vsLastMth}
                                        </span>
                                    </div>
                                )}
                            </div>
                            <div className="p-3 bg-success/10 rounded-lg">
                                <DollarSign className="w-6 h-6 text-success" />
                            </div>
                        </div>
                    </CardContent>
                </Card>

                {/* New Clients */}
                <Card>
                    <CardContent className="pt-6">
                        <div className="flex items-center justify-between">
                            <div>
                                <p className="text-caption text-muted-foreground">{analyticsT.newClients}</p>
                                <p className="text-h3 font-semibold">{analytics.clients.new}</p>
                                {analytics.clients.change !== null && (
                                    <div className="flex items-center gap-1 mt-1">
                                        {analytics.clients.change >= 0 ? (
                                            <ArrowUpRight className="w-4 h-4 text-success" />
                                        ) : (
                                            <ArrowDownRight className="w-4 h-4 text-destructive" />
                                        )}
                                        <span className={`text-caption ${analytics.clients.change >= 0 ? 'text-success' : 'text-destructive'}`}>
                                            {Math.abs(analytics.clients.change).toFixed(1)}% {analyticsT.vsLastMth}
                                        </span>
                                    </div>
                                )}
                            </div>
                            <div className="p-3 bg-info/10 rounded-lg">
                                <Users className="w-6 h-6 text-info" />
                            </div>
                        </div>
                    </CardContent>
                </Card>

                {/* Appointments */}
                <Card>
                    <CardContent className="pt-6">
                        <div className="flex items-center justify-between">
                            <div>
                                <p className="text-caption text-muted-foreground">{analyticsT.appointments}</p>
                                <p className="text-h3 font-semibold">{analytics.appointments.total}</p>
                                {analytics.appointments.change !== null && (
                                    <div className="flex items-center gap-1 mt-1">
                                        {analytics.appointments.change >= 0 ? (
                                            <ArrowUpRight className="w-4 h-4 text-success" />
                                        ) : (
                                            <ArrowDownRight className="w-4 h-4 text-destructive" />
                                        )}
                                        <span className={`text-caption ${analytics.appointments.change >= 0 ? 'text-success' : 'text-destructive'}`}>
                                            {Math.abs(analytics.appointments.change).toFixed(1)}% {analyticsT.vsLastMth}
                                        </span>
                                    </div>
                                )}
                            </div>
                            <div className="p-3 bg-warning/10 rounded-lg">
                                <Calendar className="w-6 h-6 text-warning" />
                            </div>
                        </div>
                    </CardContent>
                </Card>

                {/* Chat Conversion */}
                <Card>
                    <CardContent className="pt-6">
                        <div className="flex items-center justify-between">
                            <div>
                                <p className="text-caption text-muted-foreground">{analyticsT.convRate}</p>
                                <p className="text-h3 font-semibold">{analytics.chat.conversionRate.toFixed(1)}%</p>
                                <p className="text-caption text-muted-foreground mt-1">
                                    {analytics.chat.conversions} de {analytics.chat.leads} leads
                                </p>
                            </div>
                            <div className="p-3 bg-primary/10 rounded-lg">
                                <MessageSquare className="w-6 h-6 text-primary" />
                            </div>
                        </div>
                    </CardContent>
                </Card>
            </div>

            {/* Charts */}
            <Tabs defaultValue="overview" className="space-y-6">
                <TabsList>
                    <TabsTrigger value="overview">{analyticsT.overview}</TabsTrigger>
                    <TabsTrigger value="conversion">{analyticsT.conversions}</TabsTrigger>
                    <TabsTrigger value="activity">{analyticsT.activity}</TabsTrigger>
                </TabsList>

                <TabsContent value="overview">
                    <div className="grid lg:grid-cols-3 gap-6">
                        <Card className="lg:col-span-2">
                            <CardHeader>
                                <CardTitle className="text-h4">{analyticsT.revenueVsAppt}</CardTitle>
                            </CardHeader>
                            <CardContent>
                                <Suspense fallback={<Skeleton className="h-[350px]" />}>
                                    <OverviewChart />
                                </Suspense>
                            </CardContent>
                        </Card>

                        <Card>
                            <CardHeader>
                                <CardTitle className="text-h4">{analyticsT.mainMetrics}</CardTitle>
                            </CardHeader>
                            <CardContent>
                                <Suspense fallback={<Skeleton className="h-[350px]" />}>
                                    <TopMetrics />
                                </Suspense>
                            </CardContent>
                        </Card>
                    </div>
                </TabsContent>

                <TabsContent value="conversion">
                    <div className="grid gap-6">
                        <Card>
                            <CardHeader>
                                <CardTitle className="text-h4">{analyticsT.convFunnel}</CardTitle>
                            </CardHeader>
                            <CardContent>
                                <Suspense fallback={<Skeleton className="h-[400px]" />}>
                                    <ConversionFunnel steps={analytics.funnel} />
                                </Suspense>
                            </CardContent>
                        </Card>

                    </div>
                </TabsContent>

                <TabsContent value="activity">
                    <Card>
                        <CardHeader>
                            <CardTitle className="text-h4">{analyticsT.recentActivity}</CardTitle>
                        </CardHeader>
                        <CardContent>
                            <Suspense fallback={<Skeleton className="h-[400px]" />}>
                                <RecentActivity />
                            </Suspense>
                        </CardContent>
                    </Card>
                </TabsContent>
            </Tabs>

            {/* Quick Links */}
            <div className="grid sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-6 gap-4">
                <Link href="/admin/analytics/receita">
                    <Card className="hover:shadow-md transition-all cursor-pointer border-pampas-dark/10 hover:border-success/30">
                        <CardContent className="pt-6">
                            <div className="flex flex-col items-center gap-3 text-center">
                                <div className="p-2 bg-success/10 rounded-full">
                                    <DollarSign className="w-5 h-5 text-success" />
                                </div>
                                <span className="font-medium text-body-sm">{financeT.title}</span>
                            </div>
                        </CardContent>
                    </Card>
                </Link>

                <Link href="/admin/analytics/conversao">
                    <Card className="hover:shadow-md transition-all cursor-pointer border-pampas-dark/10 hover:border-info/30">
                        <CardContent className="pt-6">
                            <div className="flex flex-col items-center gap-3 text-center">
                                <div className="p-2 bg-info/10 rounded-full">
                                    <TrendingUp className="w-5 h-5 text-info" />
                                </div>
                                <span className="font-medium text-body-sm">{analyticsT.conversions}</span>
                            </div>
                        </CardContent>
                    </Card>
                </Link>

                <Link href="/admin/analytics/satisfacao">
                    <Card className="hover:shadow-md transition-all cursor-pointer border-pampas-dark/10 hover:border-warning/30">
                        <CardContent className="pt-6">
                            <div className="flex flex-col items-center gap-3 text-center">
                                <div className="p-2 bg-warning/10 rounded-full">
                                    <MessageSquare className="w-5 h-5 text-warning" />
                                </div>
                                <span className="font-medium text-body-sm">{analyticsT.satisfaction}</span>
                            </div>
                        </CardContent>
                    </Card>
                </Link>

                <Link href="/admin/analytics/tendencias">
                    <Card className="hover:shadow-md transition-all cursor-pointer border-pampas-dark/10 hover:border-primary/30">
                        <CardContent className="pt-6">
                            <div className="flex flex-col items-center gap-3 text-center">
                                <div className="p-2 bg-primary/10 rounded-full">
                                    <Zap className="w-5 h-5 text-primary" />
                                </div>
                                <span className="font-medium text-body-sm">{analyticsT.trends}</span>
                            </div>
                        </CardContent>
                    </Card>
                </Link>

                <Link href="/admin/analytics/clientes">
                    <Card className="hover:shadow-md transition-all cursor-pointer border-pampas-dark/10 hover:border-secondary/30">
                        <CardContent className="pt-6">
                            <div className="flex flex-col items-center gap-3 text-center">
                                <div className="p-2 bg-secondary/10 rounded-full">
                                    <Users className="w-5 h-5 text-secondary" />
                                </div>
                                <span className="font-medium text-body-sm">{clientsT.title}</span>
                            </div>
                        </CardContent>
                    </Card>
                </Link>

                <Link href="/admin/analytics/carol">
                    <Card className="hover:shadow-md transition-all cursor-pointer border-pampas-dark/10 hover:border-brandy-rose/30">
                        <CardContent className="pt-6">
                            <div className="flex flex-col items-center gap-3 text-center">
                                <div className="p-2 bg-brandy-rose/10 rounded-full">
                                    <MessageSquareText className="w-5 h-5 text-brandy-rose" />
                                </div>
                                <span className="font-medium text-body-sm">{analyticsT.performance}</span>
                            </div>
                        </CardContent>
                    </Card>
                </Link>
            </div>
        </div>
    )
}
