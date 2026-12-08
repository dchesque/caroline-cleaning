
/**
 * Formata telefone para padrão americano (XXX) XXX-XXXX
 */
export function formatPhoneUS(value: string | null | undefined): string {
    // Remove tudo que não é número
    let numbers = (value ?? '').replace(/\D/g, '')

    // Valor legado com 11 dígitos (+1): descarta o 1
    if (numbers.length === 11 && numbers.startsWith('1')) numbers = numbers.slice(1)

    // Limita a 10 dígitos
    const limited = numbers.slice(0, 10)

    // Formata progressivamente
    if (limited.length === 0) return ''
    if (limited.length <= 3) return `(${limited}`
    if (limited.length <= 6) return `(${limited.slice(0, 3)}) ${limited.slice(3)}`
    return `(${limited.slice(0, 3)}) ${limited.slice(3, 6)}-${limited.slice(6)}`
}

/**
 * Normaliza para exatamente 10 dígitos (formato de armazenamento).
 * 11 dígitos começando com 1 perde o 1. Qualquer outra coisa → null.
 */
export function normalizePhone(input: string): string | null {
    const digits = input.replace(/\D/g, '')
    if (digits.length === 11 && digits.startsWith('1')) return digits.slice(1)
    return digits.length === 10 ? digits : null
}

/** `tel:+1…`/`sms:+1…` só quando o telefone é um número US válido; senão null (sem link). */
export function contactHref(scheme: 'tel' | 'sms', phone: string | null | undefined): string | null {
    const digits = normalizePhone(phone ?? '')
    return digits ? `${scheme}:+1${digits}` : null
}

/** First chat message: the admin greeting followed by the question the flow needs. */
export function firstChatMessage(greeting: string | null | undefined, question: string): string {
    // Greetings saved from the previous default end with their own question; drop it so the visitor reads one.
    const opening = String(greeting ?? '').replace(/\s*how can i help you today\?\s*$/i, '').trim()
    return [opening, question].filter(Boolean).join(' ')
}

/** Distinct cities of the service areas as one phrase: "A, SC, B, NC & C, NC" ('' when there is none). */
export function serviceAreaText(areas: { cidade: string | null; estado?: string | null }[], withState = true): string {
    const names = [...new Set(areas.filter((a) => a.cidade).map((a) => (withState && a.estado ? `${a.cidade}, ${a.estado}` : a.cidade as string)))]
    return names.length > 1 ? `${names.slice(0, -1).join(', ')} & ${names[names.length - 1]}` : names[0] ?? ''
}

/**
 * Termo de busca: se parece telefone (>= 3 dígitos, só caracteres de telefone),
 * vira só dígitos (sem o 1 de +1); senão volta igual.
 */
export function phoneSearchTerm(search: string): string {
    const term = search.trim()
    if (!/^[\d\s()+.-]+$/.test(term)) return search
    let digits = term.replace(/\D/g, '')
    if (digits.length < 3) return search
    if (digits.length === 11 && digits.startsWith('1')) digits = digits.slice(1)
    return digits
}

/**
 * Remove formatação do telefone, mantendo só números
 */
export function unformatPhone(value: string): string {
    return value.replace(/\D/g, '')
}

/**
 * Valida telefone americano (mesma regra de normalizePhone)
 */
export function isValidPhoneUS(value: string): boolean {
    return normalizePhone(value) !== null
}

/**
 * Valida email
 */
export function isValidEmail(value: string): boolean {
    if (!value) return true // Email é opcional
    const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/
    return emailRegex.test(value)
}

/**
 * Formata valor para moeda USD
 */
export function formatCurrencyUSD(value: number | string): string {
    const num = typeof value === 'string' ? parseFloat(value) : value
    if (isNaN(num)) return '$0.00'
    return new Intl.NumberFormat('en-US', {
        style: 'currency',
        currency: 'USD',
    }).format(num)
}

/**
 * Formata input de moeda (permite apenas números e ponto)
 */
export function formatCurrencyInput(value: string): string {
    // Remove tudo exceto números e ponto
    let cleaned = value.replace(/[^0-9.]/g, '')

    // Garante apenas um ponto decimal
    const parts = cleaned.split('.')
    if (parts.length > 2) {
        cleaned = parts[0] + '.' + parts.slice(1).join('')
    }

    // Limita a 2 casas decimais
    if (parts.length === 2 && parts[1].length > 2) {
        cleaned = parts[0] + '.' + parts[1].slice(0, 2)
    }

    return cleaned
}

/**
 * Converte string de moeda para número
 */
export function parseCurrency(value: string): number {
    const cleaned = value.replace(/[^0-9.]/g, '')
    return parseFloat(cleaned) || 0
}

/**
 * Formata ZIP Code americano (5 dígitos)
 */
export function formatZipCode(value: string): string {
    return value.replace(/\D/g, '').slice(0, 5)
}

/**
 * Valida ZIP Code americano
 */
export function isValidZipCode(value: string): boolean {
    const numbers = value.replace(/\D/g, '')
    return numbers.length === 5
}

/**
 * Formata estado para maiúsculo (2 letras)
 */
export function formatState(value: string): string {
    return value.replace(/[^a-zA-Z]/g, '').toUpperCase().slice(0, 2)
}

/**
 * Lista de estados americanos
 */
export const US_STATES = [
    { value: 'AL', label: 'Alabama' },
    { value: 'AK', label: 'Alaska' },
    { value: 'AZ', label: 'Arizona' },
    { value: 'AR', label: 'Arkansas' },
    { value: 'CA', label: 'California' },
    { value: 'CO', label: 'Colorado' },
    { value: 'CT', label: 'Connecticut' },
    { value: 'DE', label: 'Delaware' },
    { value: 'FL', label: 'Florida' },
    { value: 'GA', label: 'Georgia' },
    { value: 'HI', label: 'Hawaii' },
    { value: 'ID', label: 'Idaho' },
    { value: 'IL', label: 'Illinois' },
    { value: 'IN', label: 'Indiana' },
    { value: 'IA', label: 'Iowa' },
    { value: 'KS', label: 'Kansas' },
    { value: 'KY', label: 'Kentucky' },
    { value: 'LA', label: 'Louisiana' },
    { value: 'ME', label: 'Maine' },
    { value: 'MD', label: 'Maryland' },
    { value: 'MA', label: 'Massachusetts' },
    { value: 'MI', label: 'Michigan' },
    { value: 'MN', label: 'Minnesota' },
    { value: 'MS', label: 'Mississippi' },
    { value: 'MO', label: 'Missouri' },
    { value: 'MT', label: 'Montana' },
    { value: 'NE', label: 'Nebraska' },
    { value: 'NV', label: 'Nevada' },
    { value: 'NH', label: 'New Hampshire' },
    { value: 'NJ', label: 'New Jersey' },
    { value: 'NM', label: 'New Mexico' },
    { value: 'NY', label: 'New York' },
    { value: 'NC', label: 'North Carolina' },
    { value: 'ND', label: 'North Dakota' },
    { value: 'OH', label: 'Ohio' },
    { value: 'OK', label: 'Oklahoma' },
    { value: 'OR', label: 'Oregon' },
    { value: 'PA', label: 'Pennsylvania' },
    { value: 'RI', label: 'Rhode Island' },
    { value: 'SC', label: 'South Carolina' },
    { value: 'SD', label: 'South Dakota' },
    { value: 'TN', label: 'Tennessee' },
    { value: 'TX', label: 'Texas' },
    { value: 'UT', label: 'Utah' },
    { value: 'VT', label: 'Vermont' },
    { value: 'VA', label: 'Virginia' },
    { value: 'WA', label: 'Washington' },
    { value: 'WV', label: 'West Virginia' },
    { value: 'WI', label: 'Wisconsin' },
    { value: 'WY', label: 'Wyoming' },
]
