export interface ServicoTipo {
    id: string
    codigo: string
    nome: string
    multiplicador_preco: number
    duracao_base_minutos: number
    cor: string | null
    ativo: boolean
}

export interface Addon {
    id: string
    codigo: string
    nome: string
    preco: number
    tipo_cobranca: string
    minutos_adicionais: number
    ativo: boolean
}

export interface AddonSelecionado {
    codigo: string
    nome: string
    preco: number
    quantidade: number
    /** Per-unit minutes frozen for this edit session; form state only, never written to the `addons` column */
    minutos_adicionais?: number
    /** Units the visit value already pays for (an add-on of the recurring plan); form state only, stored as units at price 0 */
    inclusas?: number
}

export interface AppointmentFormData {
    data: string
    horario_inicio: string
    duracao_minutos: string
    tipo: string
    status: string
    valor: string
    desconto_percentual: string
    notas: string
    frequencia?: string
}

/** What the agenda views read from an `agendamentos` row joined with its client. */
export interface AgendaClient {
    id?: string
    nome?: string | null
    telefone?: string | null
    endereco_completo?: string | null
    cidade?: string | null
    estado?: string | null
    zip_code?: string | null
}

export interface AgendaAddon {
    nome: string
    preco?: number
    preco_unitario?: number
    quantidade?: number
}

export interface AgendaAppointment {
    id: string
    data: string
    horario_inicio: string
    horario_fim_estimado?: string | null
    duracao_minutos: number
    tipo?: string | null
    status: string
    valor: number
    valor_final?: number | null
    notas?: string | null
    addons?: AgendaAddon[] | null
    cliente?: AgendaClient | null
}

/** A client as the appointment form lists and selects it. */
export interface ClientOption {
    id: string
    nome: string
    telefone?: string | null
    endereco_completo?: string | null
}
