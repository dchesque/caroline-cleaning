'use client'

import { useState, useEffect } from 'react'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Bell, AlertTriangle, CheckCircle, Loader2, XCircle, Phone, Check } from 'lucide-react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { formatPhoneUS } from '@/lib/formatters'
import { phoneHref } from '@/components/leads/lead-helpers'
import { fetchAll } from '@/lib/supabase/fetch-all'
import { sumValor } from '@/components/financeiro/totals'
import { useAdminI18n } from '@/lib/admin-i18n/context'
import { createClient } from '@/lib/supabase/client'

interface Alert {
    title: string
    message: string
    type: 'warning' | 'success' | 'error'
}

/** A row of `callbacks` still waiting: Carol promised this person a call. */
interface PendingCallback {
    id: string
    telefone: string | null
    horario_preferido: string | null
    notas: string | null // Carol writes the day and what the customer wrote here
    created_at: string
    clientes?: { nome?: string | null } | null
}

export function AlertsPanel() {
    const { t, locale } = useAdminI18n()
    const dashboardT = t('dashboard')
    const commonT = t('common')
    const [alerts, setAlerts] = useState<Alert[]>([])
    const [callbacks, setCallbacks] = useState<PendingCallback[]>([])
    const [callbackCount, setCallbackCount] = useState(0)
    const [reloadKey, setReloadKey] = useState(0)
    const [isLoading, setIsLoading] = useState(true)
    const [loadFailed, setLoadFailed] = useState(false)
    const supabase = createClient()

    useEffect(() => {
        let cancelled = false
        async function fetchAlerts() {
            try {
                const collected: Alert[] = []

                const [overdue, callbacksRes, failedNotifRes, lowRatingRes] = await Promise.all([
                    // Overdue payments, paged (one request stops at 1,000 rows): the same number as Resumo's "pending"
                    fetchAll<{ valor: number }>((from, to) =>
                        supabase
                            .from('financeiro')
                            .select('valor')
                            .eq('status', 'pendente')
                            .eq('tipo', 'receita')
                            .order('id')
                            .range(from, to),
                    ).catch(() => null), // a failed read must not look like 'nothing pending': it shows the error row
                    // Pending callbacks, oldest first
                    // lists 20 (the count is of all); marking one done reloads, so the next ones come in
                    supabase
                        .from('callbacks')
                        .select('id, telefone, horario_preferido, notas, created_at, clientes(nome)', { count: 'exact' })
                        .eq('status', 'pending')
                        .order('created_at', { ascending: true })
                        .limit(20),
                    // Failed notifications (last 7 days)
                    supabase
                        .from('notificacoes')
                        .select('id', { count: 'exact', head: true })
                        .in('status', ['failed', 'error']) // /api/notifications/send writes 'error'
                        .gte('created_at', new Date(Date.now() - 7 * 24 * 60 * 60 * 1000).toISOString()),
                    // Low ratings (last 7 days)
                    supabase
                        .from('feedback')
                        .select('rating, clientes(nome)')
                        .lt('rating', 4)
                        .gte('created_at', new Date(Date.now() - 7 * 24 * 60 * 60 * 1000).toISOString())
                        .order('created_at', { ascending: false })
                        .limit(1),
                ])

                // Overdue payments
                if (overdue && overdue.length > 0) {
                    const total = sumValor(overdue)
                    const formatted = new Intl.NumberFormat(locale === 'pt-BR' ? 'pt-BR' : 'en-US', {
                        style: 'currency',
                        currency: 'USD',
                    }).format(total)
                    collected.push({
                        title: dashboardT.alerts.overduePayments,
                        message: dashboardT.alerts.overduePaymentsDesc(overdue.length, formatted),
                        type: 'warning',
                    })
                }

                // A newer reload has started: this answer is older and may still hold a call-back just marked done
                if (cancelled) return

                const failed = !overdue || !!callbacksRes.error || !!failedNotifRes.error || !!lowRatingRes.error
                if (failed) console.error('Failed to fetch alerts:', callbacksRes.error?.code, failedNotifRes.error?.code, lowRatingRes.error?.code)
                setLoadFailed(failed)

                // Pending callbacks: listed one by one below, with who to call
                const pending = (callbacksRes.data ?? []) as unknown as PendingCallback[]
                setCallbacks(pending)
                setCallbackCount(callbacksRes.count ?? pending.length)

                // Failed notifications
                if (failedNotifRes.count && failedNotifRes.count > 0) {
                    collected.push({
                        title: dashboardT.alerts.failedNotifications,
                        message: dashboardT.alerts.failedNotificationsDesc(failedNotifRes.count),
                        type: 'error',
                    })
                }

                // Low ratings
                if (lowRatingRes.data && lowRatingRes.data.length > 0) {
                    const item = lowRatingRes.data[0] as unknown as { rating: number; clientes?: { nome?: string } | null }
                    const clientName = item.clientes?.nome || 'Client'
                    collected.push({
                        title: dashboardT.alerts.lowRating,
                        message: dashboardT.alerts.lowRatingDesc(clientName, item.rating),
                        type: 'warning',
                    })
                }

                setAlerts(collected)
            } catch (err) {
                console.error('Failed to fetch alerts:', err)
                if (!cancelled) setLoadFailed(true)
            } finally {
                setIsLoading(false)
            }
        }
        fetchAlerts()
        return () => { cancelled = true }
    // eslint-disable-next-line react-hooks/exhaustive-deps -- loads on mount and after a call-back is marked done; a language switch must not refetch
    }, [reloadKey])

    const markCallbackDone = async (id: string) => {
        const { data: { user } } = await supabase.auth.getUser()
        const { data, error } = await supabase
            .from('callbacks')
            .update({ status: 'done', atendido_em: new Date().toISOString(), atendido_por: user?.id ?? null })
            .eq('id', id)
            .eq('status', 'pending')
            .select('id')
        // no row back = not saved (no permission, or already handled)
        if (error || !data?.length) {
            toast.error(dashboardT.alerts.callbackError)
            return
        }
        setCallbacks(list => list.filter(c => c.id !== id))
        setCallbackCount(n => Math.max(0, n - 1))
        setReloadKey(k => k + 1) // refill the list: more than the 20 shown may be waiting
    }

    const iconMap = {
        warning: <AlertTriangle className="w-4 h-4" />,
        success: <CheckCircle className="w-4 h-4" />,
        error: <XCircle className="w-4 h-4" />,
    }

    const colorMap = {
        warning: 'text-yellow-500',
        success: 'text-green-500',
        error: 'text-red-500',
    }

    return (
        <Card className="border-none shadow-sm">
            <CardHeader>
                <CardTitle className="flex items-center gap-2">
                    <Bell className="w-5 h-5" />
                    {dashboardT.alerts.title}
                </CardTitle>
            </CardHeader>
            <CardContent>
                {isLoading ? (
                    <div className="flex items-center justify-center py-4">
                        <Loader2 className="w-5 h-5 animate-spin text-muted-foreground" />
                    </div>
                ) : (
                    <div className="space-y-4">
                        {callbacks.length > 0 && (
                            <div className="flex gap-3 items-start">
                                <div className={`mt-0.5 ${colorMap.warning}`}>{iconMap.warning}</div>
                                <div className="flex-1 min-w-0">
                                    <p className="text-sm font-medium">{dashboardT.alerts.pendingCallbacks}</p>
                                    <p className="text-xs text-muted-foreground">{dashboardT.alerts.pendingCallbacksDesc(callbackCount)}</p>
                                    <ul className="mt-2 space-y-2">
                                        {callbacks.map(cb => (
                                            <li key={cb.id} className="flex items-center justify-between gap-2 rounded-md border p-2">
                                                <div className="min-w-0">
                                                    <p className="text-sm font-medium truncate">{cb.clientes?.nome || dashboardT.todaySchedule.unknownClient}</p>
                                                    {cb.telefone && (
                                                        <a href={phoneHref('tel', cb.telefone)} className="flex items-center gap-1 text-xs text-green-700 hover:underline">
                                                            <Phone className="w-3 h-3" />
                                                            {formatPhoneUS(cb.telefone)}
                                                        </a>
                                                    )}
                                                    <p className="text-xs text-muted-foreground">
                                                        {cb.horario_preferido ? `${cb.horario_preferido} · ` : ''}
                                                        {dashboardT.alerts.callbackAskedOn(new Date(cb.created_at).toLocaleDateString(locale, { timeZone: 'America/New_York' }))}
                                                    </p>
                                                    {cb.notas && (
                                                        // the day asked and the customer's own words; the fixed lead-in adds nothing
                                                        <p className="text-xs break-words">{cb.notas.replace(/^Callback requested via chat\.\s*/, '')}</p>
                                                    )}
                                                </div>
                                                <Button
                                                    variant="outline"
                                                    size="icon"
                                                    className="h-8 w-8 shrink-0"
                                                    title={dashboardT.alerts.callbackDone}
                                                    aria-label={dashboardT.alerts.callbackDone}
                                                    onClick={() => markCallbackDone(cb.id)}
                                                >
                                                    <Check className="w-4 h-4" />
                                                </Button>
                                            </li>
                                        ))}
                                    </ul>
                                </div>
                            </div>
                        )}
                        {alerts.map((alert, i) => (
                            <div key={i} className="flex gap-3 items-start">
                                <div className={`mt-0.5 ${colorMap[alert.type]}`}>
                                    {iconMap[alert.type]}
                                </div>
                                <div>
                                    <p className="text-sm font-medium">{alert.title}</p>
                                    <p className="text-xs text-muted-foreground">{alert.message}</p>
                                </div>
                            </div>
                        ))}
                        {loadFailed && (
                            <div className="flex items-center justify-between gap-3 text-destructive" role="alert">
                                <div className="flex items-center gap-2">
                                    <XCircle className="w-4 h-4 shrink-0" />
                                    <p className="text-sm">{dashboardT.alerts.loadError}</p>
                                </div>
                                <Button variant="outline" size="sm" onClick={() => { setIsLoading(true); setReloadKey(k => k + 1) }}>
                                    {commonT.tryAgain}
                                </Button>
                            </div>
                        )}
                        {!loadFailed && alerts.length === 0 && callbacks.length === 0 && (
                            <div className="flex items-center gap-2 text-green-600 py-2">
                                <CheckCircle className="w-4 h-4" />
                                <p className="text-sm">{dashboardT.alerts.empty}</p>
                            </div>
                        )}
                    </div>
                )}
            </CardContent>
        </Card>
    )
}
