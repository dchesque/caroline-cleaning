import { format, isValid, parseISO } from "date-fns"
import { ptBR } from "date-fns/locale"

// Kept out of lib/utils.ts so pages that only need cn() (the landing page) do not ship date-fns.

const DATE_ALIASES: Record<string, string> = { short: "MMM d", long: "MMMM d, yyyy" }

// parseISO reads a date-only string as local midnight, so the day never shifts.
export function formatDate(date: string | Date, formatStr: string = "dd/MM/yyyy") {
  if (!date) return ""
  const d = typeof date === "string" ? parseISO(date) : date
  if (!isValid(d)) return ""
  return format(d, DATE_ALIASES[formatStr] ?? formatStr, { locale: ptBR })
}
