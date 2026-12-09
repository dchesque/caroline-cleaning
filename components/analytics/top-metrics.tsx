// components/analytics/top-metrics.tsx
'use client'

import { useEffect, useState } from 'react'
import { createClient } from '@/lib/supabase/client'
import { toast } from 'sonner'
import { formatCurrency } from '@/lib/utils'
import { fetchAll } from '@/lib/supabase/fetch-all'
import {
    Star,
    Repeat,
    DollarSign,
    Users,
    type LucideIcon
} from 'lucide-react'

interface Metric {
    label: string
    value: string
    icon: LucideIcon
}

export function TopMetrics() {
    const [metrics, setMetrics] = useState<Metric[]>([])
    const [isLoading, setIsLoading] = useState(true)
    const [loadError, setLoadError] = useState<string | null>(null)
    const supabase = createClient()

    useEffect(() => {
        const fetchMetrics = async () => {
            let revenue, clients, completed, feedback
            try {
                // Cada leitura é paginada e ordenada por id; a retenção agrupa em memória em vez de uma consulta por cliente.
                ;[revenue, clients, completed, feedback] = await Promise.all([
                    fetchAll<{ valor: number }>((from, to) =>
                        supabase.from('financeiro').select('valor').eq('tipo', 'receita').eq('status', 'pago').order('id').range(from, to)),
                    fetchAll<{ id: string }>((from, to) =>
                        supabase.from('clientes').select('id').eq('status', 'ativo').is('deleted_at', null).order('id').range(from, to)),
                    fetchAll<{ cliente_id: string }>((from, to) =>
                        supabase.from('agendamentos').select('cliente_id').eq('status', 'concluido').order('id').range(from, to)),
                    fetchAll<{ rating: number }>((from, to) =>
                        supabase.from('feedback').select('rating').order('id').range(from, to)),
                ])
            } catch (e) {
                const message = e instanceof Error ? e.message : String(e)
                toast.error(message)
                setLoadError(message)
                setIsLoading(false)
                return
            }

            // Ticket médio
            const avgTicket = revenue.length > 0
                ? revenue.reduce((acc, r) => acc + Number(r.valor), 0) / revenue.length
                : 0

            // Taxa de retenção (clientes ativos com mais de 1 agendamento concluído)
            const visits = new Map<string, number>()
            completed.forEach(a => visits.set(a.cliente_id, (visits.get(a.cliente_id) ?? 0) + 1))
            const retentionCount = clients.filter(c => (visits.get(c.id) ?? 0) > 1).length
            const retentionRate = clients.length > 0 ? (retentionCount / clients.length) * 100 : 0

            // Avaliação média
            const avgRating = feedback.length > 0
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
                    value: clients.length.toString(),
                    icon: Users,
                },
            ])

            setIsLoading(false)
        }

        fetchMetrics()
    }, [supabase])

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
