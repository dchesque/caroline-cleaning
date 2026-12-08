import { Label } from '@/components/ui/label'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Sparkles, Clock } from 'lucide-react'
import { DURACOES } from './constants'
import { ServicoTipo, AppointmentFormData } from '../types'
import { useAdminI18n } from '@/lib/admin-i18n/context'

interface ServiceSectionProps {
    formData: AppointmentFormData
    onChange: (updates: Partial<AppointmentFormData>) => void
    onServiceChange: (codigo: string) => void
    serviceTypes: ServicoTipo[]
}

export function ServiceSection({
    formData,
    onChange,
    onServiceChange,
    serviceTypes
}: ServiceSectionProps) {
    const { t } = useAdminI18n()
    const agendaT = t('agenda')

    return (
        <div className="grid grid-cols-2 gap-4">
            <div className="space-y-2">
                <Label className="flex items-center gap-2">
                    <Sparkles className="w-4 h-4" />
                    {agendaT.form?.serviceType} *
                </Label>
                <Select
                    value={formData.tipo}
                    onValueChange={onServiceChange}
                >
                    <SelectTrigger className="bg-white border-gray-200 shadow-sm">
                        <SelectValue placeholder={agendaT.validation?.serviceRequired} />
                    </SelectTrigger>
                    <SelectContent>
                        {serviceTypes.map(t => (
                            <SelectItem key={t.codigo} value={t.codigo}>
                                <div className="flex items-center gap-2">
                                    <div
                                        className="w-3 h-3 rounded-full"
                                        style={{ backgroundColor: t.cor || '#BE9982' }}
                                    />
                                    {t.nome}
                                </div>
                            </SelectItem>
                        ))}
                    </SelectContent>
                </Select>
            </div>
            <div className="space-y-2">
                <Label className="flex items-center gap-2">
                    <Clock className="w-4 h-4" />
                    {agendaT.form?.duration}
                </Label>
                <Select
                    value={formData.duracao_minutos}
                    onValueChange={v => onChange({ duracao_minutos: v })}
                >
                    <SelectTrigger className="bg-white border-gray-200 shadow-sm">
                        <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                        {/* a derived base (e.g. 150 min) may not be a preset: show it anyway */}
                        {[...DURACOES, ...(DURACOES.some(d => d.value === formData.duracao_minutos) || !formData.duracao_minutos
                            ? []
                            : [{ value: formData.duracao_minutos, label: `${formData.duracao_minutos} min` }])
                        ].map(d => (
                            <SelectItem key={d.value} value={d.value}>{d.label}</SelectItem>
                        ))}
                    </SelectContent>
                </Select>
            </div>
        </div>
    )
}
