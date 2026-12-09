'use client'

import { useCallback } from 'react'
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription } from '@/components/ui/dialog'
import { Button } from '@/components/ui/button'
import { Calendar, Loader2 } from 'lucide-react'
import { useAppointmentForm } from './appointment-form/use-appointment-form'
import { ClientSelector } from './appointment-form/client-selector'
import { DateTimeSection } from './appointment-form/date-time-section'
import { ServiceSection } from './appointment-form/service-section'
import { AddonSection } from './appointment-form/addon-section'
import { ValuesSection } from './appointment-form/values-section'
import { SummaryCard } from './appointment-form/summary-card'
import { NotesSection } from './appointment-form/notes-section'
import { useAdminI18n } from '@/lib/admin-i18n/context'

interface AppointmentModalProps {
    open: boolean
    onOpenChange: (open: boolean) => void
    selectedDate?: Date
    appointmentId?: string
    preSelectedClientId?: string
    onSuccess?: () => void
}

export function AppointmentModal({
    open,
    onOpenChange,
    selectedDate,
    appointmentId,
    preSelectedClientId,
    onSuccess
}: AppointmentModalProps) {
    const { t } = useAdminI18n()
    const agendaT = t('agenda')

    const {
        formData,
        setFormData,
        clients,
        clientSearch,
        setClientSearch,
        selectedClient,
        setSelectedClient,
        serviceTypes,
        addonsDisponiveis,
        addonsSelecionados,
        toggleAddon,
        updateAddonQuantidade,
        handleServiceChange,
        handleSubmit,
        calculatedValues,
        duracaoTotal,
        calculateEndTime,
        isLoading,
        isSaving,
        visitReady,
        isRecurring
    } = useAppointmentForm({
        open,
        onOpenChange,
        selectedDate,
        appointmentId,
        preSelectedClientId,
        onSuccess
    })

    const handleFormUpdate = useCallback((updates: Partial<typeof formData>) => {
        setFormData(prev => ({ ...prev, ...updates }))
    }, [setFormData])

    return (
        <Dialog open={open} onOpenChange={onOpenChange}>
            <DialogContent className="max-w-2xl max-h-[90vh] overflow-y-auto">
                <DialogHeader>
                    <DialogTitle className="flex items-center gap-2">
                        <Calendar className="w-5 h-5 text-[#C48B7F]" />
                        {appointmentId ? agendaT.modal?.editTitle : agendaT.modal?.newTitle}
                    </DialogTitle>
                    <DialogDescription>
                        {appointmentId ? agendaT.modal?.editDescription : agendaT.modal?.newDescription}
                    </DialogDescription>
                </DialogHeader>

                <form onSubmit={handleSubmit} className="space-y-6">
                    <ClientSelector
                        selectedClient={selectedClient}
                        onSelect={setSelectedClient}
                        clients={clients}
                        searchTerm={clientSearch}
                        onSearchChange={setClientSearch}
                        isLoading={isLoading}
                    />

                    <DateTimeSection
                        formData={formData}
                        onChange={handleFormUpdate}
                        isEdit={!!appointmentId}
                        isRecurring={isRecurring}
                    />

                    <ServiceSection
                        formData={formData}
                        onChange={handleFormUpdate}
                        onServiceChange={handleServiceChange}
                        serviceTypes={serviceTypes}
                    />

                    <AddonSection
                        addonsDisponiveis={addonsDisponiveis}
                        addonsSelecionados={addonsSelecionados}
                        toggleAddon={toggleAddon}
                        updateAddonQuantidade={updateAddonQuantidade}
                    />

                    <ValuesSection
                        formData={formData}
                        onChange={handleFormUpdate}
                    />

                    <SummaryCard
                        calculations={calculatedValues}
                        duracaoTotal={duracaoTotal}
                        horarioInicio={formData.horario_inicio}
                        horarioFim={calculateEndTime(formData.horario_inicio, duracaoTotal)}
                        addonsCount={addonsSelecionados.length}
                    />

                    <NotesSection
                        notes={formData.notas}
                        onChange={(notes) => handleFormUpdate({ notas: notes })}
                    />

                    {/* Botões */}
                    <div className="flex justify-end gap-3 pt-2">
                        <Button
                            type="button"
                            variant="outline"
                            onClick={() => onOpenChange(false)}
                        >
                            {agendaT.modal?.cancel}
                        </Button>
                        <Button
                            type="submit"
                            disabled={isSaving || !visitReady}
                            className="bg-[#C48B7F] hover:bg-[#A66D60]"
                        >
                            {isSaving ? (
                                <>
                                    <Loader2 className="w-4 h-4 mr-2 animate-spin" />
                                    {agendaT.modal?.saving}
                                </>
                            ) : (
                                appointmentId ? t('common').saveChanges : agendaT.modal?.save
                            )}
                        </Button>
                    </div>
                </form>
            </DialogContent>
        </Dialog>
    )
}