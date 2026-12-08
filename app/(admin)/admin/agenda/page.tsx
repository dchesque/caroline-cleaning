'use client'

import { useState, useEffect, useCallback, useRef } from 'react'
import { CalendarView } from '@/components/agenda/calendar-view'
import { loadedRange } from '@/components/agenda/range'
import { createClient } from '@/lib/supabase/client'
import { Loader2, AlertCircle, RefreshCw } from 'lucide-react'
import { useAdminI18n } from '@/lib/admin-i18n/context'
import { toast } from 'sonner'
import { parseISO } from 'date-fns'
import { todayNY } from '@/lib/utils'
import { Button } from '@/components/ui/button'
import type { AgendaAppointment } from '@/components/agenda/types'

export default function AgendaPage() {
    const { t } = useAdminI18n()
    const agendaT = t('agenda')

    // the day on screen: it decides which visits are loaded
    const [currentDate, setCurrentDate] = useState(() => parseISO(todayNY())) // the company's today (New York), not the browser's
    // null until the first load ends: later loads keep the calendar (and its view) on screen
    const [appointments, setAppointments] = useState<AgendaAppointment[] | null>(null)
    const [isLoading, setIsLoading] = useState(true)
    const [error, setError] = useState<string | null>(null)
    const supabase = createClient()
    const { from, to } = loadedRange(currentDate)
    const lastRequest = useRef(0)

    const fetchAppointments = useCallback(async () => {
        const request = ++lastRequest.current
        setIsLoading(true)
        setError(null)
        try {
            // Only the period on screen: a request with no date filter stops at the server's row cap (1000) and
            // the visits left out simply do not appear.
            // shortcut: one request per period, so a month with more than 1000 visits would be cut; page it with .range() if that day comes.
            const { data, error: queryError } = await supabase
                .from('agendamentos')
                .select(`
                *,
                cliente:clientes(id, nome, endereco_completo, cidade, estado, zip_code, telefone)
            `)
                .gte('data', from)
                .lte('data', to)
                .order('data')
                .order('horario_inicio')

            if (request !== lastRequest.current) return // the admin already moved to another period: that answer wins
            if (queryError) throw queryError
            setAppointments(data || [])
        } catch (err) {
            if (request !== lastRequest.current) return
            console.error('Failed to fetch appointments:', err)
            setError(agendaT.error?.load || 'Failed to load appointments')
            toast.error(agendaT.error?.load)
        } finally {
            if (request === lastRequest.current) setIsLoading(false)
        }
    // eslint-disable-next-line react-hooks/exhaustive-deps -- loads when the period changes only: a language switch must not refetch (it would discard unsaved edits / reset the view)
    }, [supabase, from, to])

    useEffect(() => {
        fetchAppointments()
    }, [fetchAppointments])

    if (error) {
        return (
            <div className="h-[60vh] flex flex-col items-center justify-center gap-4">
                <AlertCircle className="w-10 h-10 text-destructive" />
                <p className="text-sm text-muted-foreground">{error}</p>
                <Button variant="outline" onClick={fetchAppointments}>
                    <RefreshCw className="w-4 h-4 mr-2" />
                    {t('common').update}
                </Button>
            </div>
        )
    }

    if (!appointments) {
        return (
            <div className="h-[60vh] flex items-center justify-center">
                <Loader2 className="w-8 h-8 animate-spin text-primary" />
            </div>
        )
    }

    return (
        <div className="space-y-6">
            <div>
                <h1 className="font-heading text-3xl text-foreground">{agendaT.title}</h1>
                <p className="text-sm text-muted-foreground">{agendaT.subtitle}</p>
            </div>
            {/* dimmed while another period loads: what is on screen is still the period before */}
            <div className={isLoading ? 'opacity-60 transition-opacity' : undefined} aria-busy={isLoading}>
                <CalendarView
                    appointments={appointments}
                    currentDate={currentDate}
                    onDateChange={setCurrentDate}
                    onRefresh={fetchAppointments}
                />
            </div>
        </div>
    )
}
