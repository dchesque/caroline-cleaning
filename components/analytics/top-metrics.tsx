// components/analytics/top-metrics.tsx
'use client'

import { useEffect, useState } from 'react'
import { createClient } from '@/lib/supabase/client'
import { toast } from 'sonner'
import { formatCurrency } from '@/lib/utils'
import {
    Star,
    Repeat,
    DollarSign,
    Users
} from 'lucide-react'

interface Metric {
    label: string
    value: string
    icon: any
}

export function TopMetrics() {
    const [metrics, setMetrics] = useState<Metric[]>([])
    const [isLoading, setIsLoading] = useState(true)
    const [loadError, setLoadError] = useState<string | null>(null)
    const supabase = createClient()

    useEffect(() => {
        const fetchMetrics = async () => {
            // Ticket médio
            const { data: revenue, error: revenueError } = await supabase
                .from('financeiro')
                .select('valor')
                .eq('tipo', 'receita')
                .eq('status', 'pago')

            const avgTicket = revenue && revenue.length > 0
                ? revenue.reduce((acc, r) => acc + r.valor, 0) / revenue.length
                : 0

            // Taxa de retenção (clientes com mais de 1 agendamento)
            const { data: clients, error: clientsError } = await supabase
                .from('clientes')
                .select('id')
                .eq('status', 'ativo')

            let retentionCount = 0
            if (clients) {
                for (const client of clients) {
                    const { count, error: countError } = await supabase
                        .from('agendamentos')
                        .select('*', { count: 'exact', head: true })
                        .eq('cliente_id', client.id)
                        .eq('status', 'concluido')

                    if (countError) {
                        toast.error(countError.message)
                        setLoadError(countError.message)
                        setIsLoading(false)
                        return
                    }
                    if (count && count > 1) retentionCount++
                }
            }

            const retentionRate = clients && clients.length > 0
                ? (retentionCount / clients.length) * 100
                : 0

            // Avaliação média
            const { data: feedback, error: feedbackError } = await supabase
                .from('feedback')
                .select('rating')

            const failure = revenueError || clientsError || feedbackError
            if (failure) {
                toast.error(failure.message)
                setLoadError(failure.message)
                setIsLoading(false)
                return
            }

            const avgRating = feedback && feedback.length > 0
                ? feedback.reduce((acc, f) => acc + f.rating, 0) / feedback.length
                : 0

            setMetrics([
                {
                    label: 'Ticket Médio',
                    value: formatCurrency(avgTicket),
                    icon: DollarSign,
                },
                {
                    label: 'Taxa de Retenção',
                    value: `${retentionRate.toFixed(1)}%`,
                    icon: Repeat,
                },
                {
                    label: 'Avaliação Média',
                    value: avgRating > 0 ? `${avgRating.toFixed(1)} ⭐` : 'N/A',
                    icon: Star,
                },
                {
                    label: 'Clientes Ativos',
                    value: clients?.length.toString() || '0',
                    icon: Users,
                },
            ])

            setIsLoading(false)
        }

        fetchMetrics()
    }, [])

    if (isLoading) {
        return <div className="h-[350px] flex items-center justify-center text-muted-foreground">Carregando...</div>
    }

    if (loadError) {
        return <div className="h-[350px] flex items-center justify-center text-destructive">{loadError}</div>
    }

    return (
        <div className="space-y-4">
            {metrics.map((metric) => {
                const Icon = metric.icon
                return (
                    <div key={metric.label} className="flex items-center justify-between p-3 bg-desert-storm rounded-lg">
                        <div className="flex items-center gap-3">
                            <Icon className="w-5 h-5 text-muted-foreground" />
                            <span className="text-body-sm">{metric.label}</span>
                        </div>
                        <div className="text-right">
                            <span className="font-semibold">{metric.value}</span>
                        </div>
                    </div>
                )
            })}
        </div>
    )
}
