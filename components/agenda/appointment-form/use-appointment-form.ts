import { useState, useEffect, useMemo, useCallback } from 'react'
import { createClient } from '@/lib/supabase/client'
import { toast } from 'sonner'
import { format } from 'date-fns'
import { totalDuration, deriveOpenState } from './duration'
import { parseCurrency, phoneSearchTerm } from '@/lib/formatters'
import { ServicoTipo, Addon, AddonSelecionado, AppointmentFormData } from '../types'
import { useAdminI18n } from '@/lib/admin-i18n/context'
import { runRecurrencesNow } from '@/lib/actions/recurrences'
import { readRecurrenceActivation, type InactiveRecurrence, type RecurrenceActivation } from '@/lib/recurrence-form'

interface UseAppointmentFormProps {
    open: boolean
    onOpenChange: (open: boolean) => void
    selectedDate?: Date
    appointmentId?: string
    preSelectedClientId?: string
    onSuccess?: () => void
}

export function useAppointmentForm({
    open,
    onOpenChange,
    selectedDate,
    appointmentId,
    preSelectedClientId,
    onSuccess
}: UseAppointmentFormProps) {
    const { t } = useAdminI18n()
    const agendaT = t('agenda')

    const [isLoading, setIsLoading] = useState(false)
    const [isSaving, setIsSaving] = useState(false)
    // an existing visit must be fully loaded (with its add-on snapshot) before it can be saved
    const [visitReady, setVisitReady] = useState(false)
    const [clients, setClients] = useState<any[]>([])
    const [serviceTypes, setServiceTypes] = useState<ServicoTipo[]>([])
    const [addonsDisponiveis, setAddonsDisponiveis] = useState<Addon[]>([])
    const [clientSearch, setClientSearch] = useState('')
    const [selectedClient, setSelectedClient] = useState<any>(null)
    const [addonsSelecionados, setAddonsSelecionados] = useState<AddonSelecionado[]>([])
    const [dataLoaded, setDataLoaded] = useState(false)

    const [formData, setFormData] = useState<AppointmentFormData>({
        data: '',
        horario_inicio: '09:00',
        duracao_minutos: '180',
        tipo: '',
        status: 'agendado',
        valor: '',
        desconto_percentual: '0',
        notas: '',
        frequencia: 'one_time'
    })

    const supabase = useMemo(() => createClient(), [])

    // Carregar dados estáticos apenas uma vez
    useEffect(() => {
        let mounted = true
        const fetchData = async () => {
            const [servicosRes, addonsRes] = await Promise.all([
                supabase.from('servicos_tipos').select('*').eq('ativo', true).order('ordem'),
                supabase.from('addons').select('*').eq('ativo', true).order('ordem')
            ])

            if (!mounted) return

            if (servicosRes.data) setServiceTypes(servicosRes.data)
            if (addonsRes.data) setAddonsDisponiveis(addonsRes.data)
            setDataLoaded(true)
        }
        fetchData()
        return () => { mounted = false }
    }, [supabase])

    // Controlar reset e inicialização quando o modal abre
    useEffect(() => {
        setVisitReady(false)
        if (!open) return

        const init = async () => {
            if (appointmentId) {
                setIsLoading(true)
                try {
                    const { data: app, error } = await supabase
                        .from('agendamentos')
                        .select('*, cliente:clientes(*)')
                        .eq('id', appointmentId)
                        .single()

                    if (app && !error) {
                        const savedAddons: AddonSelecionado[] = Array.isArray(app.addons)
                            ? app.addons.map((a: any) => ({
                                codigo: a.codigo || a.id,
                                nome: a.nome,
                                preco: a.preco || a.preco_unitario || 0,
                                quantidade: a.quantidade || 1
                            }))
                            : []

                        // duracao_minutos is the saved TOTAL. One lookup (no `ativo` filter) feeds both the
                        // base and each saved add-on's frozen minutes, so open and save agree.
                        const catalogMinutes: Record<string, number | null> = {}
                        if (savedAddons.length > 0) {
                            const { data: minutes, error: minError } = await supabase
                                .from('addons')
                                .select('codigo, minutos_adicionais')
                                .in('codigo', savedAddons.map(a => a.codigo))
                            if (minError) throw minError
                            minutes?.forEach(m => { catalogMinutes[m.codigo] = m.minutos_adicionais })
                        }
                        const { base: baseMinutes, addons: snapshotAddons } =
                            deriveOpenState(app.duracao_minutos, savedAddons, catalogMinutes)

                        setFormData({
                            data: app.data,
                            horario_inicio: app.horario_inicio.substring(0, 5),
                            duracao_minutos: baseMinutes.toString(),
                            tipo: app.tipo,
                            status: app.status,
                            valor: app.valor?.toString() || '',
                            desconto_percentual: app.desconto_percentual?.toString() || '0',
                            notas: app.notas || '',
                            frequencia: 'one_time' // Em edição, não mudamos a recorrência aqui para não quebrar a série toda, a menos que especificado
                        })
                        setSelectedClient(app.cliente)

                        // Garantir que os addons carregados correspondam ao tipo AddonSelecionado
                        setAddonsSelecionados(snapshotAddons)
                        setVisitReady(true)
                    }
                } catch (error) {
                    console.error('Error loading appointment:', error)
                    toast.error(agendaT.error?.load)
                } finally {
                    setIsLoading(false)
                }
            } else {
                setVisitReady(true)
                setFormData({
                    data: selectedDate ? format(selectedDate, 'yyyy-MM-dd') : '',
                    horario_inicio: '09:00',
                    duracao_minutos: '180',
                    tipo: serviceTypes.length > 0 ? serviceTypes[0].codigo : '',
                    status: 'agendado',
                    valor: '',
                    desconto_percentual: '0',
                    notas: '',
                    frequencia: 'one_time'
                })

                setAddonsSelecionados([])
                setClientSearch('')
                setClients([])

                if (preSelectedClientId) {
                    const { data } = await supabase
                        .from('clientes')
                        .select('id, nome, telefone, endereco_completo')
                        .eq('id', preSelectedClientId)
                        .single()

                    if (data) setSelectedClient(data)
                } else {
                    setSelectedClient(null)
                }
            }
        }

        init()
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [open, selectedDate, preSelectedClientId, appointmentId, supabase])

    // Efeito colateral seguro para preencher tipo default quando serviços carregarem
    useEffect(() => {
        if (open && dataLoaded && serviceTypes.length > 0) {
            setFormData(prev => {
                if (!prev.tipo && !appointmentId) {
                    return { ...prev, tipo: serviceTypes[0].codigo }
                }
                return prev
            })
        }
    }, [dataLoaded, open, serviceTypes, appointmentId])

    // Buscar clientes com debounce
    useEffect(() => {
        if (clientSearch.length < 2) {
            setClients([])
            return
        }

        const searchClients = async () => {
            setIsLoading(true)
            const { data } = await supabase
                .from('clientes')
                .select('id, nome, telefone, endereco_completo')
                .is('deleted_at', null)
                .or(`nome.ilike.%${clientSearch}%,telefone.ilike.%${phoneSearchTerm(clientSearch)}%`)
                .limit(5)

            setClients(data || [])
            setIsLoading(false)
        }

        const debounce = setTimeout(searchClients, 300)
        return () => clearTimeout(debounce)
    }, [clientSearch, supabase])

    // Calcular valores
    const calculatedValues = useMemo(() => {
        const valorBase = parseCurrency(formData.valor) || 0
        const valorAddons = addonsSelecionados.reduce((acc, a) => acc + (a.preco * a.quantidade), 0)
        const subtotal = valorBase + valorAddons
        const desconto = parseCurrency(formData.desconto_percentual) || 0
        const valorDesconto = subtotal * (desconto / 100)
        const valorFinal = subtotal - valorDesconto

        return { valorBase, valorAddons, subtotal, desconto, valorDesconto, valorFinal }
    }, [formData.valor, formData.desconto_percentual, addonsSelecionados])

    // Calcular duração total
    const duracaoTotal = useMemo(() => {
        const duracaoBase = parseInt(formData.duracao_minutos) || 180
        // each selected add-on carries its own minutes (frozen at open, or from the catalogue when added now)
        return totalDuration(duracaoBase, addonsSelecionados)
    }, [formData.duracao_minutos, addonsSelecionados])

    // Calcular horário de término
    const calculateEndTime = (startTime: string, durationMinutes: number): string => {
        const [hours, minutes] = startTime.split(':').map(Number)
        const totalMinutes = hours * 60 + minutes + durationMinutes
        const endHours = Math.floor(totalMinutes / 60) % 24
        const endMinutes = totalMinutes % 60
        return `${endHours.toString().padStart(2, '0')}:${endMinutes.toString().padStart(2, '0')}`
    }

    // Toggle addon
    const toggleAddon = useCallback((addon: Addon) => {
        setAddonsSelecionados(prev => {
            const exists = prev.find(a => a.codigo === addon.codigo)
            if (exists) {
                return prev.filter(a => a.codigo !== addon.codigo)
            }
            return [...prev, {
                codigo: addon.codigo,
                nome: addon.nome,
                preco: addon.preco,
                quantidade: 1,
                minutos_adicionais: addon.minutos_adicionais || 0
            }]
        })
    }, [])

    // Atualizar quantidade do addon
    const updateAddonQuantidade = useCallback((codigo: string, quantidade: number) => {
        if (quantidade < 1) return
        setAddonsSelecionados(prev => prev.map(a =>
            a.codigo === codigo ? { ...a, quantidade } : a
        ))
    }, [])

    // Atualizar duração quando muda o serviço
    const handleServiceChange = (codigo: string) => {
        const servico = serviceTypes.find(s => s.codigo === codigo)
        if (servico) {
            setFormData(prev => ({
                ...prev,
                tipo: codigo,
                duracao_minutos: servico.duracao_base_minutos.toString()
            }))
        }
    }

    const handleSubmit = async (e: React.FormEvent) => {
        e.preventDefault()

        if (!visitReady) return

        if (!selectedClient) {
            toast.error(agendaT.validation?.clientRequired)
            return
        }

        if (!formData.data) {
            toast.error(agendaT.validation?.dateRequired)
            return
        }

        if (!formData.tipo) {
            toast.error(agendaT.validation?.serviceRequired)
            return
        }

        const startsRecurrence = !appointmentId && !!formData.frequencia && formData.frequencia !== 'one_time'
        // recorrencias.valor is NOT NULL and is the price of every generated visit
        if (startsRecurrence && !(calculatedValues.valorBase > 0)) {
            toast.error(t('clients').modal.validation.recurrenceValueInvalid)
            return
        }

        setIsSaving(true)

        try {
            // An old inactive recurrence of the customer is turned back on instead of inserting a second row beside its
            // future visits (recurrenceActivation: the rule shared with the contract page and the edit-client modal).
            let inactive: InactiveRecurrence | null = null
            let activation: RecurrenceActivation = 'insert'
            if (startsRecurrence) {
                // One active recurrence per customer: a second one would double the series. Read before anything is written.
                const { data: active, error: activeError } = await supabase
                    .from('recorrencias')
                    .select('id')
                    .eq('cliente_id', selectedClient.id)
                    .eq('ativo', true)
                    .limit(1)
                if (activeError) throw activeError
                if (active?.length) {
                    toast.error(agendaT.recurrenceExists)
                    return
                }
                const reusable = await readRecurrenceActivation(supabase, selectedClient.id)
                if (reusable.error) throw reusable.error
                inactive = reusable.row
                activation = reusable.plan
            }

            const horarioFim = calculateEndTime(formData.horario_inicio, duracaoTotal)

            const payload = {
                cliente_id: selectedClient.id,
                data: formData.data,
                horario_inicio: formData.horario_inicio,
                horario_fim_estimado: horarioFim,
                duracao_minutos: duracaoTotal,
                tipo: formData.tipo,
                status: formData.status,
                valor: calculatedValues.valorBase || null,
                valor_addons: calculatedValues.valorAddons || null,
                desconto_percentual: calculatedValues.desconto || null,
                // minutes are session state, not part of the stored add-on shape
                addons: addonsSelecionados.length > 0
                    ? addonsSelecionados.map(({ codigo, nome, preco, quantidade }) => ({ codigo, nome, preco, quantidade }))
                    : null,
                notas: formData.notas.trim() || null
            }

            if (appointmentId) {
                const { error } = await supabase
                    .from('agendamentos')
                    .update(payload)
                    .eq('id', appointmentId)

                if (error) throw error
                toast.success(agendaT.success?.updated)
            } else {
                const { data: newApp, error } = await supabase
                    .from('agendamentos')
                    .insert([payload])
                    .select()
                    .single()

                if (error) throw error

                // Se houver frequência, cria a recorrência e engatilha o cron
                if (formData.frequencia && formData.frequencia !== 'one_time') {
                    // Undo what this save created; the undo's own errors are read too
                    const undo = async (recurrenceId?: string) => {
                        // .select('id') so that 0 rows removed (RLS) counts as a failed undo
                        const { data: delApp, error: delAppErr } = await supabase
                            .from('agendamentos').delete().eq('id', newApp.id).select('id')
                        let delRecErr: unknown = null
                        if (recurrenceId) {
                            // A row made by this save is removed; a reused one goes back to inactive with the dates it had
                            // (its other columns are rewritten by whatever turns it on next).
                            const { data: delRec, error } = inactive
                                ? await supabase.from('recorrencias')
                                    .update({ ativo: false, data_inicio: inactive.data_inicio, ultimo_agendamento: inactive.ultimo_agendamento })
                                    .eq('id', recurrenceId).select('id')
                                : await supabase.from('recorrencias').delete().eq('id', recurrenceId).select('id')
                            delRecErr = error ?? (delRec?.length ? null : new Error('recorrencia not removed'))
                        }
                        if (delAppErr || !delApp?.length || delRecErr) {
                            console.error('Undo of recurring save failed', delAppErr, delRecErr)
                            toast.error(agendaT.undoFailed)
                        }
                    }

                    // Descobre o dia preferido baseado na data inicial
                    const dateObj = new Date(`${formData.data}T12:00:00.000Z`)
                    const dayNames = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday']
                    const diaPreferido = dayNames[dateObj.getUTCDay()]

                    const columns = {
                        frequencia: formData.frequencia,
                        dia_preferido: diaPreferido,
                        horario: formData.horario_inicio,
                        tipo_servico: formData.tipo,
                        duracao_minutos: duracaoTotal,
                        valor: calculatedValues.valorBase || null,
                        ativo: true
                    }
                    // The series starts after the visit booked above: the generator creates nothing up to ultimo_agendamento.
                    const startsHere = { data_inicio: formData.data, ultimo_agendamento: formData.data }
                    // A reused row that still has visits ahead keeps its data_inicio, and its ultimo_agendamento unless
                    // the visit booked now is later. With none ahead it starts over at this visit, exactly as a new row.
                    const reuseDates = activation === 'reuse_reset'
                        ? startsHere
                        : (inactive?.ultimo_agendamento ?? '') >= formData.data ? {} : { ultimo_agendamento: formData.data }
                    const { data: recurrence, error: recError } = inactive
                        ? await supabase
                            .from('recorrencias')
                            .update({
                                ...columns,
                                // the old row's weekdays, per-day services and add-ons would otherwise outlive this form's single weekday
                                dias_semana: [diaPreferido],
                                servicos_por_dia: [],
                                addons_selecionados: [],
                                ...reuseDates,
                            })
                            .eq('id', inactive.id)
                            .select()
                            .single()
                        : await supabase
                            .from('recorrencias')
                            .insert([{ cliente_id: selectedClient.id, ...columns, ...startsHere }])
                            .select()
                            .single()

                    if (recError || !recurrence) {
                        // a reused row may have been written even though no row came back: put it back as it was
                        await undo(inactive?.id)
                        throw recError ?? new Error('recorrencias write returned no row')
                    }

                    // Associa a recorrência ao agendamento base
                    const { error: linkError } = await supabase
                        .from('agendamentos')
                        .update({ recorrencia_id: recurrence.id, e_recorrente: true })
                        .eq('id', newApp.id)

                    if (linkError) {
                        await undo(recurrence.id)
                        throw linkError
                    }

                    // Saved already: a failure here only delays the visits to the nightly job.
                    // The call itself can reject (network drop, tab older than the last deploy): same warning, never "not saved".
                    const generated = await runRecurrencesNow().catch(() => ({ error: 'unreachable' }))
                    if ('error' in generated) toast.warning(agendaT.recurrenceVisitsDeferred)
                }

                // Notify admins via Evolution API (fire-and-forget)
                fetch('/api/notify', {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({
                        event: 'newAppointment',
                        data: {
                            name: selectedClient?.nome,
                            service: formData.tipo,
                            date: formData.data,
                            time: formData.horario_inicio?.substring(0, 5),
                            phone: selectedClient?.telefone,
                            address: selectedClient?.endereco_completo,
                        },
                    }),
                }).catch(() => {})

                toast.success(agendaT.success?.created)
            }

            onOpenChange(false)
            onSuccess?.()

        } catch (error) {
            console.error('Error saving appointment:', error)
            toast.error(appointmentId ? agendaT.error?.update : agendaT.error?.create)
        } finally {
            setIsSaving(false)
        }
    }

    return {
        formData,
        setFormData,
        clients,
        setClients,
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
        visitReady
    }
}
