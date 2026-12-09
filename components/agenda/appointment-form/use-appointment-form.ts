import { useState, useEffect, useMemo, useCallback, useRef } from 'react'
import { createClient } from '@/lib/supabase/client'
import { toast } from 'sonner'
import { format } from 'date-fns'
import { deriveOpenState } from './duration'
import { endTime, formDuration, formValues, initialStartTime, openAddons, overlapping, recurrenceRow, visitPayload } from './save-payload'
import { clientSearchFilter } from '@/components/clientes/search-filter'
import { ServicoTipo, Addon, AddonSelecionado, AppointmentFormData, ClientOption } from '../types'
import { useAdminI18n } from '@/lib/admin-i18n/context'
import { runRecurrencesNow } from '@/lib/actions/recurrences'
import { NO_NEW_VISITS_STATUS } from '@/lib/services/recurrences'
import { isServiceTypeRefused, readInactiveRecurrences, recurrenceActivation, type InactiveRecurrence } from '@/lib/recurrence-form'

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
    const { t, locale } = useAdminI18n()
    const agendaT = t('agenda')

    const [isLoading, setIsLoading] = useState(false)
    const [isSaving, setIsSaving] = useState(false)
    // an existing visit must be fully loaded (with its add-on snapshot) before it can be saved
    const [visitReady, setVisitReady] = useState(false)
    const [clients, setClients] = useState<ClientOption[]>([])
    const [serviceTypes, setServiceTypes] = useState<ServicoTipo[]>([])
    const [addonsDisponiveis, setAddonsDisponiveis] = useState<Addon[]>([])
    const [clientSearch, setClientSearch] = useState('')
    const [selectedClient, setSelectedClient] = useState<ClientOption | null>(null)
    const [addonsSelecionados, setAddonsSelecionados] = useState<AddonSelecionado[]>([])
    const [dataLoaded, setDataLoaded] = useState(false)
    const [isRecurring, setIsRecurring] = useState(false)
    // the existing visit as it was when the form opened; null for a new one
    const loaded = useRef<{ status: string; slot: string } | null>(null)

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
        loaded.current = null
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
                            ? app.addons.map((a: { codigo?: string; id?: string; nome: string; preco?: number; preco_unitario?: number; quantidade?: number }) => ({
                                codigo: a.codigo || a.id,
                                nome: a.nome,
                                preco: a.preco || a.preco_unitario || 0,
                                quantidade: a.quantidade || 1
                            }))
                            : []

                        // duracao_minutos is the saved TOTAL. One lookup (no `ativo` filter) feeds both the
                        // base and each saved add-on's frozen minutes, so open and save agree.
                        // The same lookup gives the price of one more unit of an add-on that came with the plan (openAddons).
                        const catalogMinutes: Record<string, number | null> = {}
                        const catalogPrice: Record<string, number | null> = {}
                        if (savedAddons.length > 0) {
                            const { data: minutes, error: minError } = await supabase
                                .from('addons')
                                .select('codigo, minutos_adicionais, preco')
                                .in('codigo', savedAddons.map(a => a.codigo))
                            if (minError) throw minError
                            minutes?.forEach(m => {
                                catalogMinutes[m.codigo] = m.minutos_adicionais
                                catalogPrice[m.codigo] = m.preco
                            })
                        }
                        const { base: baseMinutes, addons: snapshotAddons } =
                            deriveOpenState(app.duracao_minutos, openAddons(savedAddons, catalogPrice), catalogMinutes)

                        setFormData({
                            data: app.data,
                            horario_inicio: app.horario_inicio.substring(0, 5),
                            duracao_minutos: baseMinutes.toString(),
                            tipo: app.tipo,
                            status: app.status,
                            valor: app.valor?.toString() || '',
                            desconto_percentual: app.desconto_percentual?.toString() || '0',
                            notas: app.notas || '',
                            frequencia: 'one_time' // an existing visit never starts a series: the field is not shown (DateTimeSection)
                        })
                        setSelectedClient(app.cliente)
                        setIsRecurring(!!app.recorrencia_id)

                        // Garantir que os addons carregados correspondam ao tipo AddonSelecionado
                        setAddonsSelecionados(snapshotAddons)
                        loaded.current = { status: app.status, slot: `${app.data} ${app.horario_inicio.substring(0, 5)} ${app.duracao_minutos}` }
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
                setIsRecurring(false)
                setFormData({
                    data: selectedDate ? format(selectedDate, 'yyyy-MM-dd') : '',
                    horario_inicio: initialStartTime(selectedDate),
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
        // The same filter as the Clientes screen; null when nothing searchable was typed
        const filter = clientSearch.trim().length < 2 ? null : clientSearchFilter(clientSearch)
        if (!filter) {
            setClients([])
            return
        }

        const searchClients = async () => {
            setIsLoading(true)
            const { data, error } = await supabase
                .from('clientes')
                .select('id, nome, telefone, endereco_completo')
                .is('deleted_at', null)
                .or(filter)
                .limit(5)

            // a failed search must not look like "no such client": the admin would register the client again
            if (error) {
                console.error('Client search failed:', error.code)
                toast.error(t('common').error)
            }
            setClients(data || [])
            setIsLoading(false)
        }

        const debounce = setTimeout(searchClients, 300)
        return () => clearTimeout(debounce)
        // eslint-disable-next-line react-hooks/exhaustive-deps -- `t` is only the text of the error toast: a language switch must not search again
    }, [clientSearch, supabase])

    // The numbers of the summary card are the ones saved: both come from save-payload.ts
    const calculatedValues = useMemo(() => formValues(formData, addonsSelecionados), [formData, addonsSelecionados])
    const duracaoTotal = useMemo(() => formDuration(formData, addonsSelecionados), [formData, addonsSelecionados])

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
            // The customer's inactive recurrences, read before anything is written (recurrenceActivation: the rule
            // shared with the contract page and the edit-client modal).
            let inactiveRows: InactiveRecurrence[] = []
            let liveAhead: string[] = []
            // set when an old row is turned back on instead of inserting a new one
            let reused: InactiveRecurrence | null = null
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
                // The generator creates no visit for a customer marked paused or cancelled: the series would be saved,
                // the screen would say "created" and no second visit would ever appear. Asked before anything is
                // written, so it cannot be missed. A one-time visit is never asked.
                const { data: customer, error: customerError } = await supabase
                    .from('clientes')
                    .select('status')
                    .eq('id', selectedClient.id)
                    .single()
                if (customerError) throw customerError
                if (NO_NEW_VISITS_STATUS.includes(customer?.status ?? '')) {
                    const status = t('clients').status[customer.status === 'pausado' ? 'paused' : 'cancelled']
                    // shortcut: text kept here because lib/admin-i18n was not in this change; move it to agenda.recurrenceCustomerStopped there.
                    const question = locale === 'pt-BR'
                        ? `Este cliente está marcado como "${status}". Só esta visita será criada: as próximas visitas da recorrência NÃO serão geradas enquanto o status do cliente não mudar. Salvar mesmo assim?`
                        : `This client is marked "${status}". Only this visit will be created: the next visits of the recurrence will NOT be generated until the client's status changes. Save anyway?`
                    if (!confirm(question)) return
                }
                const read = await readInactiveRecurrences(supabase, selectedClient.id)
                if (read.error) throw read.error
                inactiveRows = read.inactive
                liveAhead = read.liveAhead
            }

            const payload = visitPayload(selectedClient.id, formData, addonsSelecionados, loaded.current?.status)

            // Another live visit at the same time: the Agenda on screen may be hours old and the chat books too.
            // With more than one team this can be right, so it is a question and not a block. An existing visit
            // asks only when its day, time or duration changed.
            if (loaded.current?.slot !== `${payload.data} ${payload.horario_inicio} ${payload.duracao_minutos}`) {
                let sameDay = supabase
                    .from('agendamentos')
                    .select('horario_inicio, duracao_minutos, cliente:clientes(nome)')
                    .eq('data', payload.data)
                    .not('status', 'in', '(cancelado,reagendado)')
                if (appointmentId) sameDay = sameDay.neq('id', appointmentId)
                const { data: others, error: othersError } = await sameDay
                if (othersError) throw othersError
                const clash = overlapping(others ?? [], payload.horario_inicio, payload.duracao_minutos)
                    .map(v => `${(v.cliente as { nome?: string } | null)?.nome ?? '?'} ${v.horario_inicio.substring(0, 5)}`)
                    .join(', ')
                // shortcut: text kept here because lib/admin-i18n was not in this change; move it to agenda.conflict there.
                const question = locale === 'pt-BR'
                    ? `Já existe visita neste horário: ${clash}. Salvar mesmo assim?`
                    : `There is already a visit at this time: ${clash}. Save anyway?`
                if (clash && !confirm(question)) return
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
                            // A row made by this save is removed; a reused one goes back to inactive with the ultimo_agendamento
                            // it had (its other columns are rewritten by whatever turns it on next).
                            const { data: delRec, error } = reused
                                ? await supabase.from('recorrencias')
                                    .update({ ativo: false, ultimo_agendamento: reused.ultimo_agendamento })
                                    .eq('id', recurrenceId).select('id')
                                : await supabase.from('recorrencias').delete().eq('id', recurrenceId).select('id')
                            delRecErr = error ?? (delRec?.length ? null : new Error('recorrencia not removed'))
                        }
                        if (delAppErr || !delApp?.length || delRecErr) {
                            console.error('Undo of recurring save failed', delAppErr, delRecErr)
                            toast.error(agendaT.undoFailed)
                        }
                    }

                    const write = recurrenceActivation(inactiveRows, liveAhead, recurrenceRow(formData, addonsSelecionados))
                    if (write.kind === 'reuse') reused = write.row
                    const { data: recurrence, error: recError } = write.kind === 'reuse'
                        ? await supabase.from('recorrencias').update(write.columns).eq('id', write.row.id).select().single()
                        : await supabase.from('recorrencias').insert([{ cliente_id: selectedClient.id, ...write.columns }]).select().single()

                    if (recError || !recurrence) {
                        // a reused row may have been written even though no row came back: put it back as it was
                        await undo(reused?.id)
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

                    // An old row was turned back on: its visits stay, so the new day/time/price start after them.
                    if (reused) toast.warning(t('clients').modal.recurrenceReused)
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
            // A service code the database does not accept yet (visit or recurrence): say that, not "error"
            toast.error(isServiceTypeRefused(error as { code?: string; message?: string })
                ? t('clients').modal.serviceTypeRefused
                : appointmentId ? agendaT.error?.update : agendaT.error?.create)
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
        calculateEndTime: endTime,
        isLoading,
        isSaving,
        visitReady,
        isRecurring
    }
}
