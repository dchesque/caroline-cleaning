'use client'

import { useState, useEffect } from 'react'
import {
    Dialog,
    DialogContent,
    DialogHeader,
    DialogTitle,
    DialogDescription,
} from '@/components/ui/dialog'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Textarea } from '@/components/ui/textarea'
import { Checkbox } from '@/components/ui/checkbox'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { createClient } from '@/lib/supabase/client'
import { toast } from 'sonner'
import { Plus, X, Loader2 } from 'lucide-react'
import {
    formatPhoneUS,
    normalizePhone,
    formatZipCode,
    US_STATES
} from '@/lib/formatters'
import { useAdminI18n } from '@/lib/admin-i18n/context'
import { formatCurrencyInput } from '@/lib/formatters'
import { HORARIOS } from '@/components/agenda/appointment-form/constants'
import { isServiceTypeRefused, readInactiveRecurrences, recurrenceActivation, recurrenceChange, recurrenceFormFromRow, recurrenceInputError, toggleAddonCode, type RecurrenceForm, type RecurrenceWrite } from '@/lib/recurrence-form'
import { runRecurrencesNow } from '@/lib/actions/recurrences'
import { confirmPlanForStoppedClient } from '@/lib/archive-client'
import { todayNY } from '@/lib/utils'
import { editedClientColumns } from './client-columns'

interface EditClientModalProps {
    open: boolean
    onOpenChange: (open: boolean) => void
    clientId: string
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

const TIPOS_RESIDENCIA = [
    { value: 'house', label: 'Casa' },
    { value: 'apartment', label: 'Apartamento' },
    { value: 'condo', label: 'Condomínio' },
    { value: 'townhouse', label: 'Townhouse' },
    { value: 'other', label: 'Outro' },
]

const FREQUENCIAS = [
    { value: 'weekly', label: 'Semanal' },
    { value: 'biweekly', label: 'Quinzenal' },
    { value: 'monthly', label: 'Mensal' },
    { value: 'one_time', label: 'Avulso' },
]

const DIAS_SEMANA = [
    { value: 'monday', label: 'Segunda' },
    { value: 'tuesday', label: 'Terça' },
    { value: 'wednesday', label: 'Quarta' },
    { value: 'thursday', label: 'Quinta' },
    { value: 'friday', label: 'Sexta' },
    { value: 'saturday', label: 'Sábado' },
]

const TIPOS_ACESSO = [
    { value: 'client_home', label: 'Cliente em casa' },
    { value: 'garage_code', label: 'Código da garagem' },
    { value: 'lockbox', label: 'Lockbox' },
    { value: 'key_hidden', label: 'Chave escondida' },
    { value: 'doorman', label: 'Porteiro' },
    { value: 'other', label: 'Outro' },
]

const EMPTY_FORM = {
    // Info
    nome: '',
    telefone: '',
    email: '',
    // Endereço
    endereco_completo: '',
    cidade: '',
    estado: 'FL',
    zip_code: '',
    // Casa
    tipo_residencia: 'house',
    bedrooms: '3',
    bathrooms: '2',
    square_feet: '',
    // Serviços
    frequencia: 'biweekly',
    horario: '',
    valor: '',
    diasServicos: [] as DiaServico[],
    addonsSelecionados: [] as string[],
    // Acesso
    acesso_tipo: 'client_home',
    acesso_codigo: '',
    acesso_instrucoes: '',
    tem_pets: false,
    pets_detalhes: '',
    notas_internas: ''
}

export function EditClientModal({ open, onOpenChange, clientId, onSuccess }: EditClientModalProps) {
    const { t } = useAdminI18n()
    const clientsT = t('clients')
    const supabase = createClient()
    const [isLoading, setIsLoading] = useState(false)
    const [isSaving, setIsSaving] = useState(false)
    const [servicosDisponiveis, setServicosDisponiveis] = useState<ServicoTipo[]>([])
    const [addonsDisponiveis, setAddonsDisponiveis] = useState<Addon[]>([])
    const [activeTab, setActiveTab] = useState('info')
    // The active recurrence as loaded (newest, if there are several); null when the customer has none.
    const [loadedRecurrence, setLoadedRecurrence] = useState<{ id: string; form: RecurrenceForm } | null>(null)
    // The five recurrence fields as the form opened, recurrence or not: tells whether the admin touched them.
    const [initialRecurrence, setInitialRecurrence] = useState<RecurrenceForm | null>(null)

    const [formData, setFormData] = useState(EMPTY_FORM)
    // A failed load leaves nothing to save: the form is emptied and Save is blocked until a load succeeds.
    const [loadFailed, setLoadFailed] = useState(false)

    // Fetch Data
    useEffect(() => {
        const fetchInitialData = async () => {
            if (!open || !clientId) return

            setIsLoading(true)
            setLoadFailed(false)
            try {
                // 1. Load Metadata
                const [servicosRes, addonsRes] = await Promise.all([
                    supabase.from('servicos_tipos').select('id, codigo, nome, ativo, duracao_base_minutos').eq('ativo', true).order('ordem'),
                    supabase.from('addons').select('id, codigo, nome, preco, ativo, minutos_adicionais').eq('ativo', true).order('ordem')
                ])

                if (servicosRes.data) setServicosDisponiveis(servicosRes.data)
                if (addonsRes.data) setAddonsDisponiveis(addonsRes.data)

                // 2. Load Client
                const { data: client, error: clientError } = await supabase
                    .from('clientes')
                    .select('*')
                    .eq('id', clientId)
                    .single()

                if (clientError) throw clientError

                // 3. Load Recurrence (the newest active one)
                const { data: recurrences, error: recurrenceReadError } = await supabase
                    .from('recorrencias')
                    .select('*')
                    .eq('cliente_id', clientId)
                    .eq('ativo', true)
                    .order('created_at', { ascending: false })
                    .limit(1)
                if (recurrenceReadError) throw recurrenceReadError

                const recurrence = recurrences?.[0]
                const loaded = recurrence ? recurrenceFormFromRow(recurrence) : null
                setLoadedRecurrence(recurrence && loaded ? { id: recurrence.id, form: loaded } : null)

                if (client) {
                    // What is empty in the database opens empty: a default shown here would be saved as if the customer had said it.
                    // With a recurrence these come from it, not from the customer row or defaults.
                    const recurrenceFields: RecurrenceForm = loaded ?? {
                        frequencia: client.frequencia || 'biweekly',
                        horario: '',
                        valor: '',
                        diasServicos: client.tipo_servico_padrao ? [{ dia: client.dia_preferido || 'monday', servico: client.tipo_servico_padrao }] : [],
                        addonsSelecionados: [],
                    }
                    setInitialRecurrence(recurrenceFields)
                    setFormData({
                        nome: client.nome || '',
                        telefone: client.telefone || '',
                        email: client.email || '',
                        endereco_completo: client.endereco_completo || '',
                        cidade: client.cidade || '',
                        estado: client.estado || '',
                        zip_code: client.zip_code || '',
                        tipo_residencia: client.tipo_residencia || '',
                        bedrooms: client.bedrooms?.toString() || '',
                        bathrooms: client.bathrooms?.toString() || '',
                        square_feet: client.square_feet?.toString() || '',
                        ...recurrenceFields,
                        acesso_tipo: client.acesso_tipo || '',
                        acesso_codigo: client.acesso_codigo || '',
                        acesso_instrucoes: client.acesso_instrucoes || '',
                        tem_pets: client.tem_pets || false,
                        pets_detalhes: client.pets_detalhes || '',
                        notas_internas: client.notas_internas || ''
                    })
                }
            } catch (error) {
                console.error('Error fetching client data:', error)
                toast.error('Erro ao carregar dados do cliente')
                // What is in state belongs to the customer opened before: saving it would write it onto this clientId.
                setFormData(EMPTY_FORM)
                setLoadedRecurrence(null)
                setInitialRecurrence(null)
                setLoadFailed(true)
            } finally {
                setIsLoading(false)
            }
        }

        fetchInitialData()
    }, [open, clientId, supabase])

    // Utility Functions (Shared with ClientModal, could be extracted)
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
            addonsSelecionados: toggleAddonCode(prev.addonsSelecionados, codigo, loadedRecurrence?.form.addonsSelecionados)
        }))
    }

    const isDiaUsado = (dia: string, currentIndex: number) => {
        return formData.diasServicos.some((ds, i) => ds.dia === dia && i !== currentIndex)
    }

    const handleSubmit = async () => {
        if (isLoading || loadFailed) return
        const telefone = normalizePhone(formData.telefone)
        if (!telefone) {
            toast.error(clientsT.modal.validation.phoneInvalid)
            return
        }
        // No recurrence and the recurrence fields left as they opened (a customer made by Carol or a lead form, whose
        // frequency is not one-time): nothing to validate or write there, so the rest of the customer can be edited.
        const untouched = !loadedRecurrence && !!initialRecurrence && recurrenceChange(initialRecurrence, formData) === null
        if (!untouched) {
            const inputError = recurrenceInputError(loadedRecurrence?.form ?? null, formData)
            if (inputError) {
                setActiveTab('service')
                toast.error(inputError === 'days' ? clientsT.modal.validation.recurrenceDaysInvalid : inputError === 'time' ? clientsT.modal.validation.recurrenceTimeInvalid : clientsT.modal.validation.recurrenceValueInvalid)
                return
            }
        }
        // The recurrence write: only what changed; null means no write; one-time deactivates the stored row.
        const change = untouched ? null : recurrenceChange(loadedRecurrence?.form ?? null, formData, undefined, Object.fromEntries(servicosDisponiveis.map((s) => [s.codigo, s.duracao_base_minutos ?? 0])), Object.fromEntries(addonsDisponiveis.map((a) => [a.codigo, a.minutos_adicionais ?? 0])))
        setIsSaving(true)
        try {
            // Read first: a failed read or a recurrence that changed since the modal opened stops everything, so no second active row is made.
            const { data: current, error: currentError } = await supabase
                .from('recorrencias')
                .select('id')
                .eq('cliente_id', clientId)
                .eq('ativo', true)
                .order('created_at', { ascending: false })
                .limit(1)
            if (currentError) throw currentError
            if ((current?.[0]?.id ?? null) !== (loadedRecurrence?.id ?? null)) {
                toast.error('A recorrência deste cliente mudou. Feche e abra o cliente de novo.')
                return
            }

            // A new recurrence for a customer with no active one: a new row, or an old row turned back on when it still
            // has live visits ahead (recurrenceActivation: the rule shared with the contract page and the Agenda form).
            let activation: RecurrenceWrite | null = null
            if (change && !loadedRecurrence && formData.frequencia !== 'one_time') {
                const read = await readInactiveRecurrences(supabase, clientId)
                if (read.error) throw read.error
                activation = recurrenceActivation(read.inactive, read.liveAhead, change)
            }

            // The plan would be ON for a customer the generator skips (paused or cancelled): "saved" would be a plan with
            // no visits. The same question as the Agenda form, before anything is written.
            if (change && formData.frequencia !== 'one_time' && !(await confirmPlanForStoppedClient(supabase, clientId, t))) return

            // Empty fields go as NULL; the service columns only when the service section was used (editedClientColumns).
            const clientData = editedClientColumns(formData, telefone, !untouched)

            // 1. Update Client
            const { error: updateError } = await supabase
                .from('clientes')
                .update(clientData)
                .eq('id', clientId)

            if (updateError) throw updateError

            // 2. Recurrence
            if (change) {
                // Switching to one-time turns off EVERY active row of the customer, not only the one loaded.
                const { error: recurrenceError } = formData.frequencia === 'one_time'
                    ? await supabase.from('recorrencias').update(change).eq('cliente_id', clientId).eq('ativo', true)
                    : loadedRecurrence
                        ? await supabase.from('recorrencias').update(change).eq('id', loadedRecurrence.id)
                        : activation?.kind === 'reuse'
                            ? await supabase.from('recorrencias').update(activation.columns).eq('id', activation.row.id)
                            : await supabase.from('recorrencias').insert([{ cliente_id: clientId, ...change }])
                if (recurrenceError) {
                    // The customer is already saved: say so, refresh the page behind and keep the modal open to retry.
                    console.error('Error saving recurrence:', recurrenceError.code)
                    toast.error(isServiceTypeRefused(recurrenceError) ? `${clientsT.modal.recurrenceNotSaved} ${clientsT.modal.serviceTypeRefused}` : clientsT.modal.recurrenceNotSaved)
                    onSuccess?.()
                    return
                }

                // Visits already generated are never rewritten: they keep the old weekday, time and price (or stay
                // booked after a switch to one-time). Count them and say so, or "saved" reads as "the Agenda changed".
                // Add-ons too: the generator lists them on each visit, so a visit already generated keeps the old ones.
                const oneTime = formData.frequencia === 'one_time'
                if (loadedRecurrence) {
                    const live = supabase
                        .from('agendamentos')
                        .select('id', { count: 'exact', head: true })
                        .gte('data', todayNY())
                        .not('status', 'in', '(cancelado,reagendado,concluido,no_show)')
                    // One-time turned off every active row of the customer; otherwise only the edited recurrence counts.
                    const { count, error: countError } = oneTime
                        ? await live.eq('cliente_id', clientId).not('recorrencia_id', 'is', null)
                        : await live.eq('recorrencia_id', loadedRecurrence.id)
                    const kept = countError ? null : count ?? 0
                    if (kept !== 0) {
                        toast.warning(
                            oneTime ? clientsT.modal.oneTimeVisitsKept(kept) : clientsT.modal.recurrenceVisitsKept(kept),
                            { duration: Infinity, closeButton: true }, // stays until dismissed: it is work left for the admin
                        )
                    }
                }

                if (formData.frequencia !== 'one_time') {
                    // An old row was turned back on: its visits stay, so the new day/time/price start after them.
                    if (activation?.kind === 'reuse') toast.warning(clientsT.modal.recurrenceReused)
                    // The customer and recurrence are saved: a failure here only delays the visits to the nightly job.
                    // The call itself can reject (network drop, tab older than the last deploy): same warning, never "not saved".
                    const generated = await runRecurrencesNow().catch(() => ({ error: 'unreachable' }))
                    if ('error' in generated) toast.warning(clientsT.modal.visitsDeferred)
                }
            }

            toast.success('Cliente atualizado com sucesso!')
            onSuccess?.()
            onOpenChange(false)
        } catch (error) {
            console.error('Error updating client:', (error as { code?: string })?.code)
            toast.error(isServiceTypeRefused(error as { code?: string; message?: string })
                ? `${clientsT.modal.error}. ${clientsT.modal.serviceTypeRefused}`
                : `Erro ao atualizar cliente: ${(error as { message?: string })?.message}`)
        } finally {
            setIsSaving(false)
        }
    }

    if (!open) return null

    return (
        <Dialog open={open} onOpenChange={onOpenChange}>
            <DialogContent className="max-w-2xl max-h-[90vh] overflow-y-auto">
                <DialogHeader>
                    <DialogTitle>Editar Cliente</DialogTitle>
                    <DialogDescription>
                        Atualize as informações do cliente abaixo.
                    </DialogDescription>
                </DialogHeader>

                {isLoading ? (
                    <div className="flex items-center justify-center p-8">
                        <Loader2 className="w-8 h-8 animate-spin text-[#C48B7F]" />
                    </div>
                ) : loadFailed ? (
                    <div className="space-y-4 p-4">
                        <p role="alert" className="text-sm text-red-600">
                            {clientsT.modal.loadFailed}
                        </p>
                        <div className="flex justify-end">
                            <Button variant="outline" onClick={() => onOpenChange(false)}>{t('common').close}</Button>
                        </div>
                    </div>
                ) : (
                    <Tabs value={activeTab} onValueChange={setActiveTab} className="mt-4">
                        <TabsList className="grid w-full grid-cols-4">
                            <TabsTrigger value="info">Info</TabsTrigger>
                            <TabsTrigger value="address">Endereço</TabsTrigger>
                            <TabsTrigger value="service">Serviços</TabsTrigger>
                            <TabsTrigger value="access">Acesso</TabsTrigger>
                        </TabsList>

                        {/* Tab: Info */}
                        <TabsContent value="info" className="space-y-4 mt-4">
                            <div className="grid grid-cols-2 gap-4">
                                <div className="space-y-2">
                                    <Label>Nome Completo *</Label>
                                    <Input
                                        value={formData.nome}
                                        onChange={e => handleChange('nome', e.target.value)}
                                        placeholder="Nome do cliente"
                                        className="bg-white border-gray-200 shadow-sm focus:border-brandy-rose-400 focus:ring-brandy-rose-400"
                                    />
                                </div>
                                <div className="space-y-2">
                                    <Label>Telefone *</Label>
                                    <Input
                                        value={formData.telefone}
                                        onChange={e => handleChange('telefone', formatPhoneUS(e.target.value))}
                                        placeholder="(555) 555-5555"
                                        className="bg-white border-gray-200 shadow-sm focus:border-brandy-rose-400 focus:ring-brandy-rose-400"
                                    />
                                </div>
                                <div className="space-y-2">
                                    <Label>Email</Label>
                                    <Input
                                        value={formData.email}
                                        onChange={e => handleChange('email', e.target.value)}
                                        placeholder="email@example.com"
                                        className="bg-white border-gray-200 shadow-sm focus:border-brandy-rose-400 focus:ring-brandy-rose-400"
                                    />
                                </div>
                            </div>
                        </TabsContent>

                        {/* Tab: Endereço */}
                        <TabsContent value="address" className="space-y-4 mt-4">
                            <div className="grid grid-cols-3 gap-4">
                                <div className="space-y-2">
                                    <Label>ZIP Code</Label>
                                    <Input
                                        value={formData.zip_code}
                                        onChange={e => {
                                            const val = formatZipCode(e.target.value)
                                            handleChange('zip_code', val)
                                            if (val.length === 5) fetchAddressByZip(val)
                                        }}
                                        maxLength={5}
                                        className="bg-white border-gray-200 shadow-sm focus:border-brandy-rose-400 focus:ring-brandy-rose-400"
                                    />
                                </div>
                                <div className="col-span-2 space-y-2">
                                    <Label>Endereço *</Label>
                                    <Input
                                        value={formData.endereco_completo}
                                        onChange={e => handleChange('endereco_completo', e.target.value)}
                                        className="bg-white border-gray-200 shadow-sm focus:border-brandy-rose-400 focus:ring-brandy-rose-400"
                                    />
                                </div>
                                <div className="space-y-2">
                                    <Label>Cidade</Label>
                                    <Input
                                        value={formData.cidade}
                                        onChange={e => handleChange('cidade', e.target.value)}
                                        className="bg-white border-gray-200 shadow-sm focus:border-brandy-rose-400 focus:ring-brandy-rose-400"
                                    />
                                </div>
                                <div className="space-y-2">
                                    <Label>Estado</Label>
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
                                <div className="space-y-2">
                                    <Label>Tipo Residência</Label>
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
                            </div>
                            <div className="grid grid-cols-3 gap-4">
                                <div className="space-y-2">
                                    <Label>Quartos</Label>
                                    <Input
                                        type="number"
                                        value={formData.bedrooms}
                                        onChange={e => handleChange('bedrooms', e.target.value)}
                                        className="bg-white border-gray-200 shadow-sm focus:border-brandy-rose-400 focus:ring-brandy-rose-400"
                                    />
                                </div>
                                <div className="space-y-2">
                                    <Label>Banheiros</Label>
                                    <Input
                                        type="number"
                                        step="0.5"
                                        value={formData.bathrooms}
                                        onChange={e => handleChange('bathrooms', e.target.value)}
                                        className="bg-white border-gray-200 shadow-sm focus:border-brandy-rose-400 focus:ring-brandy-rose-400"
                                    />
                                </div>
                                <div className="space-y-2">
                                    <Label>Sq. Feet</Label>
                                    <Input
                                        type="number"
                                        value={formData.square_feet}
                                        onChange={e => handleChange('square_feet', e.target.value)}
                                        className="bg-white border-gray-200 shadow-sm focus:border-brandy-rose-400 focus:ring-brandy-rose-400"
                                    />
                                </div>
                            </div>
                        </TabsContent>

                        {/* Tab: Serviços */}
                        <TabsContent value="service" className="space-y-4 mt-4">
                            <div className="space-y-4">
                                <div className="space-y-2">
                                    <Label>Frequência</Label>
                                    <Select
                                        value={formData.frequencia}
                                        onValueChange={v => {
                                            handleChange('frequencia', v)
                                            if (v !== 'weekly' && formData.diasServicos.length > 1) {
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
                                                    {(HORARIOS.includes(formData.horario) || !formData.horario ? HORARIOS : [formData.horario, ...HORARIOS]).map(h => (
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
                                        <Label>Dias e Serviços</Label>
                                        {formData.frequencia === 'weekly' && (
                                            <Button type="button" variant="outline" size="sm" onClick={addDiaServico}>
                                                <Plus className="w-4 h-4 mr-1" /> Adicionar
                                            </Button>
                                        )}
                                    </div>
                                    {formData.diasServicos.length === 0 ? (
                                        <div className="border border-dashed p-4 rounded text-center text-sm text-gray-500">
                                            Nenhum dia configurado. Clique em Adicionar.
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
                                                    {formData.diasServicos.length > 1 && (
                                                        <Button variant="ghost" size="icon" onClick={() => removeDiaServico(index)}>
                                                            <X className="w-4 h-4 text-red-500" />
                                                        </Button>
                                                    )}
                                                </div>
                                            ))}
                                        </div>
                                    )}
                                </div>

                                <div className="space-y-2">
                                    <Label>Add-ons</Label>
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
                        </TabsContent>

                        {/* Tab: Acesso */}
                        <TabsContent value="access" className="space-y-4 mt-4">
                            <div className="space-y-4">
                                <div className="space-y-2">
                                    <Label>Tipo de Acesso</Label>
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
                                            <Label>Código</Label>
                                            <Input
                                                value={formData.acesso_codigo}
                                                onChange={e => handleChange('acesso_codigo', e.target.value)}
                                                className="bg-white border-gray-200 shadow-sm focus:border-brandy-rose-400 focus:ring-brandy-rose-400"
                                            />
                                        </div>
                                        <div className="space-y-2">
                                            <Label>Instruções</Label>
                                            <Textarea
                                                value={formData.acesso_instrucoes}
                                                onChange={e => handleChange('acesso_instrucoes', e.target.value)}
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
                                        <Label htmlFor="tem_pets">Possui Pets?</Label>
                                    </div>
                                </div>
                                {formData.tem_pets && (
                                    <div className="space-y-2">
                                        <Label>Detalhes dos Pets</Label>
                                        <Textarea
                                            value={formData.pets_detalhes}
                                            onChange={e => handleChange('pets_detalhes', e.target.value)}
                                            className="bg-white border-gray-200 shadow-sm focus:border-brandy-rose-400 focus:ring-brandy-rose-400 resize-none"
                                        />
                                    </div>
                                )}
                                <div className="space-y-2">
                                    <Label>Notas Internas</Label>
                                    <Textarea
                                        value={formData.notas_internas}
                                        onChange={e => handleChange('notas_internas', e.target.value)}
                                        className="bg-white border-gray-200 shadow-sm focus:border-brandy-rose-400 focus:ring-brandy-rose-400 resize-none"
                                    />
                                </div>
                            </div>
                        </TabsContent>

                        <div className="flex justify-end gap-2 mt-6">
                            <Button variant="outline" onClick={() => onOpenChange(false)}>Cancelar</Button>
                            <Button className="bg-[#C48B7F] hover:bg-[#A66D60]" onClick={handleSubmit} disabled={isSaving}>
                                {isSaving ? <Loader2 className="w-4 h-4 animate-spin mr-2" /> : null}
                                Salvar Alterações
                            </Button>
                        </div>
                    </Tabs>
                )}
            </DialogContent>
        </Dialog>
    )
}
