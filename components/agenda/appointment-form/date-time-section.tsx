import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Badge } from '@/components/ui/badge'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { HORARIOS } from './constants'
import { AppointmentFormData } from '../types'
import { useAdminI18n } from '@/lib/admin-i18n/context'

interface DateTimeSectionProps {
    formData: AppointmentFormData
    onChange: (updates: Partial<AppointmentFormData>) => void
    /** An existing visit: the frequency is chosen only when a visit is created. */
    isEdit: boolean
    /** The existing visit belongs to a recurrence. */
    isRecurring: boolean
}

export function DateTimeSection({ formData, onChange, isEdit, isRecurring }: DateTimeSectionProps) {
    const { t, locale } = useAdminI18n()
    const agendaT = t('agenda')

    return (
        <div className="grid grid-cols-3 gap-4">
            <div className="space-y-2">
                <Label>{agendaT.form?.date} *</Label>
                <Input
                    type="date"
                    value={formData.data}
                    onChange={e => onChange({ data: e.target.value })}
                    required
                    className="bg-white border-gray-200 shadow-sm focus:border-brandy-rose-400 focus:ring-brandy-rose-400"
                />
            </div>
            <div className="space-y-2">
                <Label>{agendaT.form?.startTime} *</Label>
                <Select
                    value={formData.horario_inicio}
                    onValueChange={v => onChange({ horario_inicio: v })}
                >
                    <SelectTrigger className="bg-white border-gray-200 shadow-sm">
                        <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                        {/* a time outside the presets (a 19:00 slot, a visit booked by the chat) is shown anyway */}
                        {[...HORARIOS, ...(HORARIOS.includes(formData.horario_inicio) || !formData.horario_inicio ? [] : [formData.horario_inicio])].map(h => (
                            <SelectItem key={h} value={h}>{h}</SelectItem>
                        ))}
                    </SelectContent>
                </Select>
            </div>
            
            {/* shortcut: text kept here because lib/admin-i18n was not in this change; move it to agenda.form there. */}
            {isEdit && isRecurring && (
                <div className="space-y-2">
                    <Badge variant="secondary">{locale === 'pt-BR' ? 'Recorrente' : 'Recurring'}</Badge>
                    <p className="text-xs text-muted-foreground">
                        {locale === 'pt-BR'
                            ? 'Mudar esta visita não muda as outras da série.'
                            : 'Changing this visit does not change the others in the series.'}
                    </p>
                </div>
            )}
            {!isEdit && (
            <div className="space-y-2">
                <Label>Frequência *</Label>
                <Select
                    value={formData.frequencia || 'one_time'}
                    onValueChange={v => onChange({ frequencia: v })}
                >
                    <SelectTrigger className="bg-white border-gray-200 shadow-sm">
                        <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                        <SelectItem value="one_time">Avulso</SelectItem>
                        <SelectItem value="weekly">Semanal</SelectItem>
                        <SelectItem value="biweekly">Quinzenal</SelectItem>
                        <SelectItem value="monthly">Mensal</SelectItem>
                    </SelectContent>
                </Select>
            </div>
            )}
        </div>
    )
}
