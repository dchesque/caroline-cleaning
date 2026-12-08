import type { DayService } from '@/lib/recurrence-form'

/** The customer fields of the edit-client form (the recurrence time, price and add-ons are not `clientes` columns). */
export interface ClientFormFields {
  nome: string
  email: string
  endereco_completo: string
  cidade: string
  estado: string
  zip_code: string
  tipo_residencia: string
  bedrooms: string
  bathrooms: string
  square_feet: string
  frequencia: string
  diasServicos: DayService[]
  acesso_tipo: string
  acesso_codigo: string
  acesso_instrucoes: string
  tem_pets: boolean
  pets_detalhes: string
  notas_internas: string
}

/**
 * The `clientes` columns the edit-client form writes. An empty field is written as NULL, never as a default
 * nobody typed. `frequencia`, `tipo_servico_padrao` and `dia_preferido` are sent only with `withService`:
 * when the service section was left as it opened for a customer with no recurrence, what it shows are
 * the form's defaults, not something the customer chose.
 */
export function editedClientColumns(form: ClientFormFields, telefone: string, withService: boolean): Record<string, unknown> {
  const text = (value: string) => value.trim() || null
  return {
    nome: form.nome.trim(),
    telefone,
    email: text(form.email),
    endereco_completo: text(form.endereco_completo),
    cidade: text(form.cidade),
    estado: text(form.estado),
    zip_code: text(form.zip_code),
    tipo_residencia: text(form.tipo_residencia),
    bedrooms: parseInt(form.bedrooms) || null,
    bathrooms: parseFloat(form.bathrooms) || null,
    square_feet: parseInt(form.square_feet) || null,
    ...(withService
      ? {
          frequencia: form.frequencia,
          tipo_servico_padrao: form.diasServicos[0]?.servico ?? null,
          dia_preferido: form.diasServicos[0]?.dia ?? null,
        }
      : {}),
    acesso_tipo: text(form.acesso_tipo),
    acesso_codigo: text(form.acesso_codigo),
    acesso_instrucoes: text(form.acesso_instrucoes),
    tem_pets: form.tem_pets,
    pets_detalhes: text(form.pets_detalhes),
    notas_internas: text(form.notas_internas),
  }
}
