'use client'

import { useState, useMemo } from 'react'
import { addMonths, subMonths, addWeeks, subWeeks, addDays, subDays, format, parseISO, startOfDay } from 'date-fns'
import { ptBR, enUS } from 'date-fns/locale'
import { Button } from '@/components/ui/button'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { ChevronLeft, ChevronRight, Plus } from 'lucide-react'
import { MonthView } from './month-view'
import { WeekView } from './week-view'
import { DayView } from './day-view'
import { AppointmentModal } from './appointment-modal'
import { AppointmentDetailModal } from './appointment-detail-modal'
import { createClient } from '@/lib/supabase/client'
import { toast } from 'sonner'
import { useAdminI18n } from '@/lib/admin-i18n/context'
import { todayNY } from '@/lib/utils'
import type { AgendaAppointment } from './types'

type ViewType = 'month' | 'week' | 'day'

interface CalendarViewProps {
    appointments: AgendaAppointment[]
    /** The day on screen. The page owns it: it loads the visits of that period. */
    currentDate: Date
    onDateChange: (date: Date) => void
    onRefresh: () => void
}

export function CalendarView({ appointments, currentDate, onDateChange, onRefresh }: CalendarViewProps) {
    const { t, locale } = useAdminI18n()
    const agendaT = t('agenda')
    const dateLocale = locale === 'pt-BR' ? ptBR : enUS

    const [view, setView] = useState<ViewType>('month')
    const [isModalOpen, setIsModalOpen] = useState(false)
    const [isDetailModalOpen, setIsDetailModalOpen] = useState(false)
    // the company's day (New York), with no hour: a date with an hour opens the form at that hour
    const [selectedDate, setSelectedDate] = useState<Date>(() => parseISO(todayNY()))
    const [selectedAppointment, setSelectedAppointment] = useState<AgendaAppointment | null>(null)
    const [appointmentIdToEdit, setAppointmentIdToEdit] = useState<string | undefined>()

    const supabase = useMemo(() => createClient(), [])

    const navigate = (direction: 'prev' | 'next') => {
        if (view === 'month') {
            onDateChange(direction === 'next' ? addMonths(currentDate, 1) : subMonths(currentDate, 1))
        } else if (view === 'week') {
            onDateChange(direction === 'next' ? addWeeks(currentDate, 1) : subWeeks(currentDate, 1))
        } else {
            onDateChange(direction === 'next' ? addDays(currentDate, 1) : subDays(currentDate, 1))
        }
    }

    const handleDayClick = (date: Date) => {
        setSelectedDate(date)
        setIsModalOpen(true)
    }

    const handleSlotClick = (date: Date) => {
        setSelectedDate(date)
        setIsModalOpen(true)
    }

    const handleAppointmentClick = (appointment: AgendaAppointment) => {
        setSelectedAppointment(appointment)
        setIsDetailModalOpen(true)
    }

    const handleEditAppointment = (appointment: AgendaAppointment) => {
        setAppointmentIdToEdit(appointment.id)
        setIsDetailModalOpen(false)
        setIsModalOpen(true)
    }

    const handleDeleteAppointment = async (appointment: AgendaAppointment) => {
        if (!confirm(agendaT.detail?.confirmDelete)) return

        try {
            const { error } = await supabase
                .from('agendamentos')
                .delete()
                .eq('id', appointment.id)

            if (error) throw error
            toast.success(agendaT.detail?.deleteSuccess)
            setIsDetailModalOpen(false)
            onRefresh()
        } catch (error) {
            console.error('Error deleting appointment:', error)
            toast.error(agendaT.detail?.deleteError)
        }
    }

    return (
        <div className="space-y-4">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                <div className="flex items-center justify-between sm:justify-start w-full sm:w-auto gap-2">
                    <Button variant="outline" size="icon" onClick={() => navigate('prev')}>
                        <ChevronLeft className="h-4 w-4" />
                    </Button>
                    <div className="flex-1 sm:flex-none sm:w-48 text-center font-medium capitalize">
                        {format(currentDate, view === 'day' ? 'MMM d, yyyy' : 'MMMM yyyy', { locale: dateLocale })}
                    </div>
                    <Button variant="outline" size="icon" onClick={() => navigate('next')}>
                        <ChevronRight className="h-4 w-4" />
                    </Button>
                    <Button variant="ghost" onClick={() => onDateChange(parseISO(todayNY()))} className="hidden sm:inline-flex">
                        {agendaT.actions?.today}
                    </Button>
                </div>

                <div className="flex items-center gap-2 w-full sm:w-auto">
                    <Select value={view} onValueChange={(v) => setView(v as ViewType)}>
                        <SelectTrigger className="w-full sm:w-[120px] bg-white border-gray-200 shadow-sm">
                            <SelectValue />
                        </SelectTrigger>
                        <SelectContent>
                            <SelectItem value="month">{agendaT.views?.month}</SelectItem>
                            <SelectItem value="week">{agendaT.views?.week}</SelectItem>
                            <SelectItem value="day">{agendaT.views?.day}</SelectItem>
                        </SelectContent>
                    </Select>
                    {/* same day as the last click, but without the hour of a slot clicked before */}
                    <Button onClick={() => handleDayClick(startOfDay(selectedDate))} className="bg-[#C48B7F] hover:bg-[#A66D60] flex-1 sm:flex-none">
                        <Plus className="w-4 h-4 mr-2" />
                        {agendaT.actions?.newAppointment}
                    </Button>
                </div>
            </div>

            <div className="min-h-[600px]">
                {view === 'month' && (
                    <MonthView
                        currentDate={currentDate}
                        appointments={appointments}
                        onDayClick={handleDayClick}
                        onAppointmentClick={handleAppointmentClick}
                    />
                )}
                {view === 'week' && (
                    <WeekView
                        currentDate={currentDate}
                        appointments={appointments}
                        onSlotClick={handleSlotClick}
                        onAppointmentClick={handleAppointmentClick}
                    />
                )}
                {view === 'day' && (
                    <DayView
                        currentDate={currentDate}
                        appointments={appointments}
                        onSlotClick={handleSlotClick}
                        onAppointmentClick={handleAppointmentClick}
                    />
                )}
            </div>

            <AppointmentModal
                open={isModalOpen}
                onOpenChange={(open) => {
                    setIsModalOpen(open)
                    if (!open) setAppointmentIdToEdit(undefined)
                }}
                selectedDate={selectedDate}
                appointmentId={appointmentIdToEdit}
                onSuccess={onRefresh}
            />

            <AppointmentDetailModal
                appointment={selectedAppointment}
                open={isDetailModalOpen}
                onOpenChange={setIsDetailModalOpen}
                onEdit={handleEditAppointment}
                onDelete={handleDeleteAppointment}
            />
        </div>
    )
}
