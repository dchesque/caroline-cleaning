/** A `financeiro` row as the finance screens read it. */
export interface FinanceTransaction {
    id: string
    tipo?: 'receita' | 'custo'
    categoria: string
    subcategoria?: string | null
    descricao?: string | null
    valor: number
    data: string
    forma_pagamento?: string | null
    status: string
    cliente_id?: string | null
    clientes?: { nome?: string | null } | null
}

/** A finance category (`categorias_financeiras`). */
export interface FinanceCategory {
    id: string
    nome: string
    tipo: string
    cor?: string | null
    icone?: string | null
}
