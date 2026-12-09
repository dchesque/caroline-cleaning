'use client'

import { useState, useEffect } from 'react'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { createClient } from '@/lib/supabase/client'
import { todayNY } from '@/lib/utils'
import { Badge } from '@/components/ui/badge'
import { MapPin, Clock, Loader2, AlertCircle } from 'lucide-react'
import { useAdminI18n } from '@/lib/admin-i18n/context'
import type { AgendaAppointment } from '@/components/agenda/types'

export function TodaySchedule() {
    const { t } = useAdminI18n()
    const dashboardT = t('dashboard')
    const [isLoading, setIsLoading] = useState(true)
    const [error, setError] = useState<string | null>(null)
    const [appointments, setAppointments] = useState<AgendaAppointment[]>([])
    const supabase = createClient()

    useEffect(() => {
        async function fetchAppointments() {
            try {
                const { data, error: queryError } = await supabase
                    .from('agendamentos')
                    .select(`
                        *,
                        cliente:clientes(nome, endereco_completo, cidade, estado, zip_code)
                    `)
                    .eq('data', todayNY())
                    .not('status', 'in', '(cancelado,reagendado)') // those visits are not happening today
                    .order('horario_inicio', { ascending: true })

                if (queryError) throw queryError
                setAppointments(data || [])
            } catch (err) {
                console.error('Failed to fetch today schedule:', err)
                setError('Failed to load schedule')
            } finally {
                setIsLoading(false)
            }
        }
        fetchAppointments()
    }, [supabase])

    return (
        <Card className="h-full border-none shadow-sm">
            <CardHeader>
                <CardTitle>{dashboardT.todaySchedule.title}</CardTitle>
            </CardHeader>
            <CardContent>
                {isLoading ? (
                    <div className="flex items-center justify-center py-12">
                        <Loader2 className="w-8 h-8 animate-spin text-brandy-rose-600" />
                    </div>
                ) : error ? (
                    <div className="flex items-center gap-2 text-destructive py-4">
                        <AlertCircle className="w-5 h-5" />
                        <p className="text-sm">{error}</p>
                    </div>
                ) : !appointments?.length ? (
                    <p className="text-muted-foreground text-sm">{dashboardT.todaySchedule.empty}</p>
                ) : (
                    <div className="space-y-4">
                        {appointments.map((appointment) => (
                            <div key={appointment.id} className="flex flex-col sm:flex-row sm:items-center justify-between p-4 rounded-lg border border-[#EAE0D5] hover:bg-[#FDF8F6] transition-colors gap-3 sm:gap-4">
                                <div className="flex gap-4 items-center">
                                    <div className="flex flex-col items-center justify-center w-12 h-12 rounded-lg bg-[#EAE0D5]/50 text-[#5D5D5D] shrink-0">
                                        <span className="text-xs font-medium">
                                            {appointment.horario_inicio?.substring(0, 5)}
                                        </span>
                                    </div>
                                    <div className="min-w-0">
                                        <h4 className="font-medium text-foreground truncate">{appointment.cliente?.nome || dashboardT.todaySchedule.unknownClient}</h4>
                                        <div className="flex items-center gap-2 text-sm text-muted-foreground mt-1">
                                            <Clock className="w-3 h-3 shrink-0" />
                                            <span>{appointment.duracao_minutos ? `${Math.floor(appointment.duracao_minutos / 60)}h${appointment.duracao_minutos % 60 > 0 ? ` ${appointment.duracao_minutos % 60}min` : ''}` : '3h'}</span>
                                            <span className="text-xs">•</span>
                                            <MapPin className="w-3 h-3 shrink-0" />
                                            <span className="truncate max-w-[150px]">{[
                                                appointment.cliente?.endereco_completo,
                                                appointment.cliente?.cidade,
                                                (appointment.cliente?.estado || appointment.cliente?.zip_code) ? `${appointment.cliente?.estado || ''} ${appointment.cliente?.zip_code || ''}`.trim() : null
                                            ].filter(Boolean).join(', ') || dashboardT.todaySchedule.addressNotProvided}</span>
                                        </div>
                                    </div>
                                </div>
                                <Badge className="w-fit ml-16 sm:ml-0" variant={appointment.status === 'confirmado' ? 'default' : 'secondary'}>
                                    {appointment.status}
                                </Badge>
                            </div>
                        ))}
                    </div>
                )}
            </CardContent>
        </Card>
    )
}
