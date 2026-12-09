'use client'

import { useState, useEffect } from 'react'
import { useRouter } from 'next/navigation'
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription } from '@/components/ui/dialog'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Textarea } from '@/components/ui/textarea'
import { Checkbox } from '@/components/ui/checkbox'
import { createClient } from '@/lib/supabase/client'
import { toast } from 'sonner'
import { Loader2, ChevronLeft, ChevronRight, Plus, X } from 'lucide-react'
import {
    formatPhoneUS,
    isValidPhoneUS,
    normalizePhone,
    isValidEmail,
    formatZipCode,
    US_STATES
} from '@/lib/formatters'
import { useAdminI18n } from '@/lib/admin-i18n/context'
import { formatCurrencyInput } from '@/lib/formatters'
import { HORARIOS } from '@/components/agenda/appointment-form/constants'
import { isServiceTypeRefused, recurrenceChange, recurrenceInputError } from '@/lib/recurrence-form'
import { runRecurrencesNow } from '@/lib/actions/recurrences'

interface ClientModalProps {
    open: boolean
    onOpenChange: (open: boolean) => void
    onSuccess?: () => void
}

interface ServicoTipo {
    id: string
    codigo: string
    nome: string
    ativo: boolean
    duracao_base_minutos: number | null
}

interface Addon {
    id: string
    codigo: string
    nome: string
    preco: number
    ativo: boolean
    minutos_adicionais: number | null
}

interface DiaServico {
    dia: string
    servico: string
}

// Constantes movidas para dentro do componente para usar i18n

export function ClientModal({ open, onOpenChange, onSuccess }: ClientModalProps) {
    const { t } = useAdminI18n()
    const clientsT = t('clients')
    const common = t('common')

    const STEPS = [
        { id: 1, title: clientsT.modal.steps.basic },
        { id: 2, title: clientsT.modal.steps.address },
        { id: 3, title: clientsT.modal.steps.house },
        { id: 4, title: clientsT.modal.steps.service },
        { id: 5, title: clientsT.modal.steps.access },
    ]

    const TIPOS_RESIDENCIA = [
        { value: 'house', label: clientsT.modal.fields.residenceTypes.house },
        { value: 'apartment', label: clientsT.modal.fields.residenceTypes.apartment },
        { value: 'condo', label: clientsT.modal.fields.residenceTypes.condo },
        { value: 'townhouse', label: clientsT.modal.fields.residenceTypes.townhouse },
        { value: 'other', label: clientsT.modal.fields.residenceTypes.other },
    ]

    const FREQUENCIAS = [
        { value: 'weekly', label: clientsT.frequency.weekly },
        { value: 'biweekly', label: clientsT.frequency.biweekly },
        { value: 'monthly', label: clientsT.frequency.monthly },
        { value: 'one_time', label: clientsT.frequency.oneTime },
    ]

    const DIAS_SEMANA = [
        { value: 'monday', label: common.days.monday },
        { value: 'tuesday', label: common.days.tuesday },
        { value: 'wednesday', label: common.days.wednesday },
        { value: 'thursday', label: common.days.thursday },
        { value: 'friday', label: common.days.friday },
        { value: 'saturday', label: common.days.saturday },
    ]

    const TIPOS_ACESSO = [
        { value: 'client_home', label: clientsT.modal.fields.accessTypes.clientHome },
        { value: 'garage_code', label: clientsT.modal.fields.accessTypes.garageCode },
        { value: 'lockbox', label: clientsT.modal.fields.accessTypes.lockbox },
        { value: 'key_hidden', label: clientsT.modal.fields.accessTypes.keyHidden },
        { value: 'doorman', label: clientsT.modal.fields.accessTypes.doorman },
        { value: 'other', label: clientsT.modal.fields.accessTypes.other },
    ]
    const supabase = createClient()
    const [step, setStep] = useState(1)
    const [isLoading, setIsLoading] = useState(false)
    // The phone the admin was already warned about: a second Save with the same phone goes through.
    const [confirmedDuplicatePhone, setConfirmedDuplicatePhone] = useState<string | null>(null)
    const router = useRouter()
    const [servicosDisponiveis, setServicosDisponiveis] = useState<ServicoTipo[]>([])
    const [addonsDisponiveis, setAddonsDisponiveis] = useState<Addon[]>([])

    const [formData, setFormData] = useState({
        // Step 1
        nome: '',
        telefone: '',
        email: '',
        // Step 2
        endereco_completo: '',
        cidade: '',
        estado: 'FL',
        zip_code: '',
        // Step 3
        tipo_residencia: 'house',
        bedrooms: '3',
        bathrooms: '2',
        square_feet: '',
        // Step 4
        frequencia: 'biweekly',
        horario: '',
        valor: '',
        diasServicos: [] as DiaServico[],
        addonsSelecionados: [] as string[],
        // Step 5
        acesso_tipo: 'client_home',
        acesso_codigo: '',
        acesso_instrucoes: '',
        tem_pets: false,
        pets_detalhes: '',
        notas_internas: ''
    })

    // Fetch Initial Data
    useEffect(() => {
        const fetchInitialData = async () => {
            if (!open) return

            try {
                const [servicosRes, addonsRes] = await Promise.all([
                    supabase.from('servicos_tipos').select('id, codigo, nome, ativo, duracao_base_minutos').eq('ativo', true).order('ordem'),
                    supabase.from('addons').select('id, codigo, nome, preco, ativo, minutos_adicionais').eq('ativo', true).order('ordem')
                ])

                if (servicosRes.data) setServicosDisponiveis(servicosRes.data)
                if (addonsRes.data) setAddonsDisponiveis(addonsRes.data)
            } catch (error) {
                console.error('Error fetching data:', error)
                toast.error(common.error)
            }
        }

        fetchInitialData()
    }, [open])

    // Utility Functions
    const fetchAddressByZip = async (zipCode: string) => {
        if (zipCode.length < 5) return
        try {
            const response = await fetch(`https://api.zippopotam.us/us/${zipCode}`)
            if (response.ok) {
                const data = await response.json()
                if (data.places && data.places.length > 0) {
                    const place = data.places[0]
                    setFormData(prev => ({
                        ...prev,
                        cidade: place['place name'],
                        estado: place['state abbreviation']
                    }))
                }
            }
        } catch (error) {
            console.error('Error fetching ZIP:', error)
        }
    }

    const handleChange = (key: string, value: unknown) => {
        setFormData(prev => ({ ...prev, [key]: value }))
    }

    const nextStep = () => {
        if (validateStep(step)) {
            setStep(prev => prev + 1)
        }
    }

    const prevStep = () => setStep(prev => prev - 1)

    const validateStep = (currentStep: number) => {
        switch (currentStep) {
            case 1:
                if (!formData.nome.trim()) {
                    toast.error(clientsT.modal.validation.nameRequired)
                    return false
                }
                if (!isValidPhoneUS(formData.telefone)) {
                    toast.error(clientsT.modal.validation.phoneInvalid)
                    return false
                }
                if (formData.email && !isValidEmail(formData.email)) {
                    toast.error(clientsT.modal.validation.emailInvalid)
                    return false
                }
                return true
            case 2:
                if (!formData.endereco_completo.trim()) {
                    toast.error(clientsT.modal.validation.addressRequired)
                    return false
                }
                return true
            case 4:
                // Se frequência não for One Time, precisa selecionar dias/serviços
                if (formData.frequencia !== 'one_time' && formData.diasServicos.length === 0) {
                    // Se não tiver nenhum dia configurado, força adicionar um default (ex: Segunda / Regular)
                    // Ou avisa o erro
                    // Vamos tentar adicionar um default se estiver vazio?
                    // Melhor avisar
                    // toast.error('Configure pelo menos um dia de atendimento')
                    // return false
                    // Actually, let's auto-add if empty inside form logic or here
                }
                return true
            default:
                return true
        }
    }

    const addDiaServico = () => {
        const diasUsados = formData.diasServicos.map(ds => ds.dia)
        const proximoDia = DIAS_SEMANA.find(d => !diasUsados.includes(d.value))?.value || 'monday'
        const primeiroServico = servicosDisponiveis[0]?.codigo || 'regular'
        setFormData(prev => ({
            ...prev,
            diasServicos: [...prev.diasServicos, { dia: proximoDia, servico: primeiroServico }]
        }))
    }

    const removeDiaServico = (index: number) => {
        setFormData(prev => ({
            ...prev,
            diasServicos: prev.diasServicos.filter((_, i) => i !== index)
        }))
    }

    const updateDiaServico = (index: number, field: 'dia' | 'servico', value: string) => {
        setFormData(prev => ({
            ...prev,
            diasServicos: prev.diasServicos.map((ds, i) =>
                i === index ? { ...ds, [field]: value } : ds
            )
        }))
    }

    const toggleAddon = (codigo: string) => {
        setFormData(prev => ({
            ...prev,
            addonsSelecionados: prev.addonsSelecionados.includes(codigo)
                ? prev.addonsSelecionados.filter(c => c !== codigo)
                : [...prev.addonsSelecionados, codigo]
        }))
    }

    const isDiaUsado = (dia: string, currentIndex: number) => {
        return formData.diasServicos.some((ds, i) => ds.dia === dia && i !== currentIndex)
    }

    const handleSubmit = async () => {
        const telefone = normalizePhone(formData.telefone)
        if (!telefone) {
            toast.error(clientsT.modal.validation.phoneInvalid)
            return
        }
        {
            const inputError = recurrenceInputError(null, formData)
            if (inputError) {
                setStep(4)
                toast.error(inputError === 'days' ? clientsT.modal.validation.recurrenceDaysInvalid : inputError === 'time' ? clientsT.modal.validation.recurrenceTimeInvalid : clientsT.modal.validation.recurrenceValueInvalid)
                return
            }
        }
        setIsLoading(true)
        try {
            // The same phone twice splits the customer's history, and the chat then talks to the newest row.
            // `like %digits` also finds rows stored as 1XXXXXXXXXX or +1XXXXXXXXXX. A failed read stops the save.
            if (confirmedDuplicatePhone !== telefone) {
                const { data: existing, error: existingError } = await supabase
                    .from('clientes')
                    .select('id, nome')
                    .like('telefone', `%${telefone}`)
                    .is('deleted_at', null)
                    .order('created_at', { ascending: false })
                    .limit(1)
                if (existingError) throw existingError
                if (existing?.[0]) {
                    const { id, nome } = existing[0]
                    setConfirmedDuplicatePhone(telefone)
                    toast.warning(clientsT.modal.duplicatePhone(nome), {
                        duration: Infinity,
                        closeButton: true,
                        action: { label: clientsT.modal.duplicateOpen, onClick: () => router.push(`/admin/clientes/${id}`) },
                    })
                    return
                }
            }

            // Preparar dados
            const servicoPrincipal = formData.diasServicos[0]?.servico || 'regular'
            const diaPrincipal = formData.diasServicos[0]?.dia || 'monday'

            // 1. Criar Cliente
            const { data: newClient, error: createError } = await supabase
                .from('clientes')
                .insert([{
                    nome: formData.nome.trim(),
                    telefone,
                    email: formData.email.trim() || null,
                    endereco_completo: formData.endereco_completo.trim(),
                    cidade: formData.cidade.trim() || null,
                    estado: formData.estado,
                    zip_code: formData.zip_code.trim() || null,
                    tipo_residencia: formData.tipo_residencia,
                    bedrooms: parseInt(formData.bedrooms) || null,
                    bathrooms: parseFloat(formData.bathrooms) || null,
                    square_feet: parseInt(formData.square_feet) || null,
                    // Dados padrão para filtros
                    tipo_servico_padrao: servicoPrincipal,
                    frequencia: formData.frequencia,
                    dia_preferido: diaPrincipal,
                    // a recurring customer is already a customer (after migration 42 nothing else promotes a lead)
                    status: formData.frequencia !== 'one_time' ? 'ativo' : 'lead',
                    // Acesso
                    acesso_tipo: formData.acesso_tipo,
                    acesso_codigo: formData.acesso_codigo.trim() || null,
                    acesso_instrucoes: formData.acesso_instrucoes.trim() || null,
                    tem_pets: formData.tem_pets,
                    pets_detalhes: formData.pets_detalhes.trim() || null,
                    notas_internas: formData.notas_internas.trim() || null,
                }])
                .select()
                .single()

            if (createError) throw createError

            // 2. Criar Recorrência (se não for avulso, ou se quiser criar sempre)
            // Vamos criar sempre, mas ativo apenas se não for One Time?
            // Ou criar como "ativo" se for recorrente.
            // Se for One Time, talvez não precise de reccorencia, mas o sistema pode depender dela.
            // Vamos seguir a lógica: se One Time, não cria recorrência ativa.

            // null for a one-time customer; the duration is the chosen service's (Services screen) plus the add-ons' minutes
            const recurrence = recurrenceChange(null, formData, undefined, Object.fromEntries(servicosDisponiveis.map((s) => [s.codigo, s.duracao_base_minutos ?? 0])), Object.fromEntries(addonsDisponiveis.map((a) => [a.codigo, a.minutos_adicionais ?? 0])))
            if (recurrence) {
                const { error: recurrenceError } = await supabase
                    .from('recorrencias')
                    .insert([{ cliente_id: newClient.id, ...recurrence }])

                if (recurrenceError) {
                    // The customer exists: staying open for a retry would insert it twice. Say what is missing and close as on success.
                    console.error('Error saving recurrence:', recurrenceError.code)
                    toast.error(isServiceTypeRefused(recurrenceError) ? `${clientsT.modal.recurrenceNotSaved} ${clientsT.modal.serviceTypeRefused}` : clientsT.modal.recurrenceNotSaved)
                    onOpenChange(false)
                    onSuccess?.()
                    resetForm()
                    return
                }

                // The customer and recurrence are saved: a failure here only delays the visits to the nightly job.
                // The call itself can reject (network drop, tab older than the last deploy): the catch below would then say
                // "not saved" and keep the modal open, and a second Save would insert the customer again.
                const generated = await runRecurrencesNow().catch(() => ({ error: 'unreachable' }))
                if ('error' in generated) toast.warning(clientsT.modal.visitsDeferred)
            }

            toast.success(clientsT.modal.success)
            onOpenChange(false)
            onSuccess?.()
            resetForm()
        } catch (error) {
            console.error('Error saving client:', (error as { code?: string })?.code)
            toast.error(isServiceTypeRefused(error as { code?: string; message?: string }) ? `${clientsT.modal.error}. ${clientsT.modal.serviceTypeRefused}` : clientsT.modal.error)
        } finally {
            setIsLoading(false)
        }
    }

    const resetForm = () => {
        setStep(1)
        setConfirmedDuplicatePhone(null)
        setFormData({
            nome: '',
            telefone: '',
            email: '',
            endereco_completo: '',
            cidade: '',
            estado: 'FL',
            zip_code: '',
            tipo_residencia: 'house',
            bedrooms: '3',
            bathrooms: '2',
            square_feet: '',
            frequencia: 'biweekly',
            horario: '',
            valor: '',
            diasServicos: [],
            addonsSelecionados: [],
            acesso_tipo: 'client_home',
            acesso_codigo: '',
            acesso_instrucoes: '',
            tem_pets: false,
            pets_detalhes: '',
            notas_internas: ''
        })
    }

    if (!open) return null

    return (
        <Dialog open={open} onOpenChange={onOpenChange}>
            <DialogContent className="max-w-2xl max-h-[90vh] overflow-y-auto">
                <DialogHeader>
                    <DialogTitle>{clientsT.modal.newTitle}</DialogTitle>
                    <DialogDescription>
                        {clientsT.modal.stepOf.replace('{step}', step.toString()).replace('{total}', STEPS.length.toString())}: {STEPS[step - 1].title}
                    </DialogDescription>
                </DialogHeader>

                <div className="mt-4">
                    {/* Step 1: Info */}
                    {step === 1 && (
                        <div className="space-y-4">
                            <div className="space-y-2">
                                <Label>{clientsT.modal.fields.fullName} *</Label>
                                <Input
                                    value={formData.nome}
                                    onChange={e => handleChange('nome', e.target.value)}
                                    placeholder={clientsT.modal.fields.fullNamePlaceholder}
                                    className="bg-white border-gray-200 shadow-sm focus:border-brandy-rose-400 focus:ring-brandy-rose-400"
                                />
                            </div>
                            <div className="grid grid-cols-2 gap-4">
                                <div className="space-y-2">
                                    <Label>{clientsT.modal.fields.phone} *</Label>
                                    <Input
                                        value={formData.telefone}
                                        onChange={e => handleChange('telefone', formatPhoneUS(e.target.value))}
                                        placeholder="(555) 555-5555"
                                        className="bg-white border-gray-200 shadow-sm focus:border-brandy-rose-400 focus:ring-brandy-rose-400"
                                    />
                                </div>
                                <div className="space-y-2">
                                    <Label>{clientsT.modal.fields.email}</Label>
                                    <Input
                                        value={formData.email}
                                        onChange={e => handleChange('email', e.target.value)}
                                        placeholder="john@example.com"
                                        className="bg-white border-gray-200 shadow-sm focus:border-brandy-rose-400 focus:ring-brandy-rose-400"
                                    />
                                </div>
                            </div>
                        </div>
                    )}

                    {/* Step 2: Endereço */}
                    {step === 2 && (
                        <div className="space-y-4">
                            <div className="grid grid-cols-3 gap-4">
                                <div className="space-y-2">
                                    <Label>{clientsT.modal.fields.zipCode}</Label>
                                    <Input
                                        value={formData.zip_code}
                                        onChange={e => {
                                            const val = formatZipCode(e.target.value)
                                            handleChange('zip_code', val)
                                            if (val.length === 5) fetchAddressByZip(val)
                                        }}
                                        maxLength={5}
                                        placeholder="00000"
                                        className="bg-white border-gray-200 shadow-sm focus:border-brandy-rose-400 focus:ring-brandy-rose-400"
                                    />
                                </div>
                                <div className="col-span-2 space-y-2">
                                    <Label>{clientsT.modal.fields.address} *</Label>
                                    <Input
                                        value={formData.endereco_completo}
                                        onChange={e => handleChange('endereco_completo', e.target.value)}
                                        placeholder={clientsT.modal.fields.addressPlaceholder}
                                        className="bg-white border-gray-200 shadow-sm focus:border-brandy-rose-400 focus:ring-brandy-rose-400"
                                    />
                                </div>
                            </div>
                            <div className="grid grid-cols-2 gap-4">
                                <div className="space-y-2">
                                    <Label>{clientsT.modal.fields.city}</Label>
                                    <Input
                                        value={formData.cidade}
                                        onChange={e => handleChange('cidade', e.target.value)}
                                        className="bg-white border-gray-200 shadow-sm focus:border-brandy-rose-400 focus:ring-brandy-rose-400"
                                    />
                                </div>
                                <div className="space-y-2">
                                    <Label>{clientsT.modal.fields.state}</Label>
                                    <Select
                                        value={formData.estado}
                                        onValueChange={v => handleChange('estado', v)}
                                    >
                                        <SelectTrigger className="bg-white border-gray-200 shadow-sm"><SelectValue /></SelectTrigger>
                                        <SelectContent className='max-h-[200px]'>
                                            {US_STATES.map(s => (
                                                <SelectItem key={s.value} value={s.value}>{s.value}</SelectItem>
                                            ))}
                                        </SelectContent>
                                    </Select>
                                </div>
                            </div>
                        </div>
                    )}

                    {/* Step 3: Casa */}
                    {step === 3 && (
                        <div className="space-y-4">
                            <div className="space-y-2">
                                <Label>{clientsT.modal.fields.residenceType}</Label>
                                <Select
                                    value={formData.tipo_residencia}
                                    onValueChange={v => handleChange('tipo_residencia', v)}
                                >
                                    <SelectTrigger className="bg-white border-gray-200 shadow-sm"><SelectValue /></SelectTrigger>
                                    <SelectContent>
                                        {TIPOS_RESIDENCIA.map(t => (
                                            <SelectItem key={t.value} value={t.value}>{t.label}</SelectItem>
                                        ))}
                                    </SelectContent>
                                </Select>
                            </div>
                            <div className="grid grid-cols-3 gap-4">
                                <div className="space-y-2">
                                    <Label>{clientsT.modal.fields.bedrooms}</Label>
                                    <Input
                                        type="number"
                                        value={formData.bedrooms}
                                        onChange={e => handleChange('bedrooms', e.target.value)}
                                        className="bg-white border-gray-200 shadow-sm focus:border-brandy-rose-400 focus:ring-brandy-rose-400"
                                    />
                                </div>
                                <div className="space-y-2">
                                    <Label>{clientsT.modal.fields.bathrooms}</Label>
                                    <Input
                                        type="number"
                                        step="0.5"
                                        value={formData.bathrooms}
                                        onChange={e => handleChange('bathrooms', e.target.value)}
                                        className="bg-white border-gray-200 shadow-sm focus:border-brandy-rose-400 focus:ring-brandy-rose-400"
                                    />
                                </div>
                                <div className="space-y-2">
                                    <Label>{clientsT.modal.fields.sqFeet}</Label>
                                    <Input
                                        type="number"
                                        value={formData.square_feet}
                                        onChange={e => handleChange('square_feet', e.target.value)}
                                        placeholder="ex: 2000"
                                        className="bg-white border-gray-200 shadow-sm focus:border-brandy-rose-400 focus:ring-brandy-rose-400"
                                    />
                                </div>
                            </div>
                        </div>
                    )}

                    {/* Step 4: Serviços */}
                    {step === 4 && (
                        <div className="space-y-4">
                            <div className="space-y-2">
                                <Label>{clientsT.modal.fields.frequency}</Label>
                                <Select
                                    value={formData.frequencia}
                                    onValueChange={v => {
                                        handleChange('frequencia', v)
                                        // Se mudar pra weekly ou biweekly, resetar dias?
                                        // Não necessariamente.
                                        // Mas se for weekly, pode ter múltiplos dias. Outros tipos geralmente 1?
                                        // Vamos deixar flexível.
                                        if (v !== 'weekly' && formData.diasServicos.length > 1) {
                                            // Se não for weekly, segura apenas o primeiro dia
                                            setFormData(prev => ({
                                                ...prev,
                                                frequencia: v,
                                                diasServicos: prev.diasServicos.slice(0, 1)
                                            }))
                                        }
                                    }}
                                >
                                    <SelectTrigger className="bg-white border-gray-200 shadow-sm"><SelectValue /></SelectTrigger>
                                    <SelectContent>
                                        {FREQUENCIAS.map(f => (
                                            <SelectItem key={f.value} value={f.value}>{f.label}</SelectItem>
                                        ))}
                                    </SelectContent>
                                </Select>
                            </div>

                            {formData.frequencia !== 'one_time' && (
                                <div className="grid grid-cols-2 gap-4">
                                    <div className="space-y-2">
                                        <Label>{t('agenda').form?.startTime} *</Label>
                                        <Select value={formData.horario} onValueChange={v => handleChange('horario', v)}>
                                            <SelectTrigger className="bg-white border-gray-200 shadow-sm"><SelectValue /></SelectTrigger>
                                            <SelectContent>
                                                {HORARIOS.map(h => (
                                                    <SelectItem key={h} value={h}>{h}</SelectItem>
                                                ))}
                                            </SelectContent>
                                        </Select>
                                    </div>
                                    <div className="space-y-2">
                                        <Label>{clientsT.modal.fields.visitValue} *</Label>
                                        <div className="relative">
                                            <span className="absolute left-3 top-1/2 -translate-y-1/2 text-muted-foreground">$</span>
                                            <Input
                                                value={formData.valor}
                                                onChange={e => handleChange('valor', formatCurrencyInput(e.target.value))}
                                                placeholder="0.00"
                                                className="pl-7 bg-white border-gray-200 shadow-sm"
                                            />
                                        </div>
                                    </div>
                                </div>
                            )}

                            <div className="space-y-2">
                                <div className="flex items-center justify-between">
                                    <Label>{clientsT.modal.fields.daysAndServices}</Label>
                                    {formData.frequencia === 'weekly' && (
                                        <Button type="button" variant="outline" size="sm" onClick={addDiaServico}>
                                            <Plus className="w-4 h-4 mr-1" /> {clientsT.modal.fields.add}
                                        </Button>
                                    )}
                                </div>
                                {formData.diasServicos.length === 0 ? (
                                    <div className="border border-dashed p-4 rounded text-center text-sm text-gray-500">
                                        <p>{clientsT.modal.fields.noDays}</p>
                                        <Button type="button" variant="link" onClick={addDiaServico}>{clientsT.modal.fields.addDay}</Button>
                                    </div>
                                ) : (
                                    <div className="space-y-2">
                                        {formData.diasServicos.map((ds, index) => (
                                            <div key={index} className="flex gap-2 items-center bg-gray-50 p-2 rounded">
                                                <Select
                                                    value={ds.dia}
                                                    onValueChange={v => updateDiaServico(index, 'dia', v)}
                                                >
                                                    <SelectTrigger className="w-[140px] bg-white border-gray-200 shadow-sm"><SelectValue /></SelectTrigger>
                                                    <SelectContent>
                                                        {DIAS_SEMANA.map(d => (
                                                            <SelectItem key={d.value} value={d.value} disabled={isDiaUsado(d.value, index)}>{d.label}</SelectItem>
                                                        ))}
                                                    </SelectContent>
                                                </Select>
                                                <Select
                                                    value={ds.servico}
                                                    onValueChange={v => updateDiaServico(index, 'servico', v)}
                                                >
                                                    <SelectTrigger className="flex-1 bg-white border-gray-200 shadow-sm"><SelectValue /></SelectTrigger>
                                                    <SelectContent>
                                                        {servicosDisponiveis.map(s => (
                                                            <SelectItem key={s.codigo} value={s.codigo}>{s.nome}</SelectItem>
                                                        ))}
                                                    </SelectContent>
                                                </Select>
                                                {/* Botão remover apenas se tiver mais de 1 ou se permitir remover o único */}
                                                <Button variant="ghost" size="icon" onClick={() => removeDiaServico(index)}>
                                                    <X className="w-4 h-4 text-red-500" />
                                                </Button>
                                            </div>
                                        ))}
                                    </div>
                                )}
                            </div>

                            <div className="space-y-2">
                                <Label>{clientsT.modal.fields.addons}</Label>
                                <p className="text-xs text-muted-foreground">{clientsT.modal.fields.addonsNote}</p>
                                <div className="grid grid-cols-2 gap-2">
                                    {addonsDisponiveis.map(addon => (
                                        <div
                                            key={addon.codigo}
                                            onClick={() => toggleAddon(addon.codigo)}
                                            className={`p-2 border rounded cursor-pointer flex items-center gap-2 ${formData.addonsSelecionados.includes(addon.codigo) ? 'bg-[#FDF8F6] border-[#C48B7F]' : 'hover:bg-gray-50'}`}
                                        >
                                            <Checkbox checked={formData.addonsSelecionados.includes(addon.codigo)} />
                                            <span className="text-sm">{addon.nome}</span>
                                        </div>
                                    ))}
                                </div>
                            </div>
                        </div>
                    )}

                    {/* Step 5: Acesso */}
                    {step === 5 && (
                        <div className="space-y-4">
                            <div className="space-y-2">
                                <Label>{clientsT.modal.fields.accessType}</Label>
                                <Select
                                    value={formData.acesso_tipo}
                                    onValueChange={v => handleChange('acesso_tipo', v)}
                                >
                                    <SelectTrigger className="bg-white border-gray-200 shadow-sm"><SelectValue /></SelectTrigger>
                                    <SelectContent>
                                        {TIPOS_ACESSO.map(t => (
                                            <SelectItem key={t.value} value={t.value}>{t.label}</SelectItem>
                                        ))}
                                    </SelectContent>
                                </Select>
                            </div>
                            {formData.acesso_tipo !== 'client_home' && (
                                <>
                                    <div className="space-y-2">
                                        <Label>{clientsT.modal.fields.code}</Label>
                                        <Input
                                            value={formData.acesso_codigo}
                                            onChange={e => handleChange('acesso_codigo', e.target.value)}
                                            placeholder="Ex: 1234"
                                            className="bg-white border-gray-200 shadow-sm focus:border-brandy-rose-400 focus:ring-brandy-rose-400"
                                        />
                                    </div>
                                    <div className="space-y-2">
                                        <Label>{clientsT.modal.fields.instructions}</Label>
                                        <Textarea
                                            value={formData.acesso_instrucoes}
                                            onChange={e => handleChange('acesso_instrucoes', e.target.value)}
                                            placeholder="Onde encontrar a chave, etc."
                                            className="bg-white border-gray-200 shadow-sm focus:border-brandy-rose-400 focus:ring-brandy-rose-400 resize-none"
                                        />
                                    </div>
                                </>
                            )}
                            <div className="space-y-2 pt-2 border-t">
                                <div className="flex items-center gap-2">
                                    <Checkbox
                                        id="tem_pets"
                                        checked={formData.tem_pets}
                                        onCheckedChange={c => handleChange('tem_pets', !!c)}
                                    />
                                    <Label htmlFor="tem_pets">{clientsT.modal.fields.hasPets}</Label>
                                </div>
                            </div>
                            {formData.tem_pets && (
                                <div className="space-y-2">
                                    <Label>{clientsT.modal.fields.petsDetails}</Label>
                                    <Textarea
                                        value={formData.pets_detalhes}
                                        onChange={e => handleChange('pets_detalhes', e.target.value)}
                                        placeholder="Ex: 1 cachorro grande, dócil."
                                        className="bg-white border-gray-200 shadow-sm focus:border-brandy-rose-400 focus:ring-brandy-rose-400 resize-none"
                                    />
                                </div>
                            )}
                            <div className="space-y-2">
                                <Label>{clientsT.modal.fields.internalNotes}</Label>
                                <Textarea
                                    value={formData.notas_internas}
                                    onChange={e => handleChange('notas_internas', e.target.value)}
                                    placeholder="Observações gerais sobre o cliente..."
                                    className="bg-white border-gray-200 shadow-sm focus:border-brandy-rose-400 focus:ring-brandy-rose-400 resize-none"
                                />
                            </div>
                        </div>
                    )}

                    {/* Footer Actions */}
                    <div className="flex justify-between mt-8 pt-4 border-t">
                        {step > 1 ? (
                            <Button variant="outline" onClick={prevStep}>
                                <ChevronLeft className="w-4 h-4 mr-2" />
                                {clientsT.modal.buttons.previous}
                            </Button>
                        ) : (
                            <div />
                        )}

                        {step < STEPS.length ? (
                            <Button onClick={nextStep} className="bg-[#C48B7F] hover:bg-[#A66D60]">
                                {clientsT.modal.buttons.next}
                                <ChevronRight className="w-4 h-4 ml-2" />
                            </Button>
                        ) : (
                            <Button onClick={handleSubmit} disabled={isLoading} className="bg-[#C48B7F] hover:bg-[#A66D60]">
                                {isLoading ? <Loader2 className="w-4 h-4 animate-spin mr-2" /> : null}
                                {clientsT.modal.buttons.finish}
                            </Button>
                        )}
                    </div>

                    {/* Stepper Indicator */}
                    <div className="flex justify-center gap-2 mt-4">
                        {STEPS.map(s => (
                            <div
                                key={s.id}
                                className={`h-2 w-2 rounded-full ${s.id === step ? 'bg-[#C48B7F]' : (s.id < step ? 'bg-[#C48B7F]/50' : 'bg-gray-200')}`}
                            />
                        ))}
                    </div>
                </div>
            </DialogContent>
        </Dialog>
    )
}
