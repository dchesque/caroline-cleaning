import { parseCurrency } from '@/lib/formatters'

interface RecurrenceInputs {
  /** 'HH:MM' */
  horario: string
  /** Text typed in the currency input. */
  valor: string
}

/** Which input blocks the save, or null when both are usable. */
export function recurrenceInputError({ horario, valor }: RecurrenceInputs): 'time' | 'value' | null {
  if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(horario)) return 'time'
  if (!(parseCurrency(valor) > 0)) return 'value'
  return null
}

/**
 * The time and price columns to write. With no stored recurrence (`loaded` null) both go; otherwise only
 * the one the admin changed, so renaming a customer leaves them exactly as stored. Off: nothing.
 */
export function recurrenceFieldsToSend(
  enabled: boolean,
  loaded: RecurrenceInputs | null,
  form: RecurrenceInputs
): { horario?: string; valor?: number } {
  if (!enabled) return {}
  const out: { horario?: string; valor?: number } = {}
  if (!loaded || loaded.horario !== form.horario) out.horario = `${form.horario}:00`
  if (!loaded || parseCurrency(loaded.valor) !== parseCurrency(form.valor)) out.valor = parseCurrency(form.valor)
  return out
}
