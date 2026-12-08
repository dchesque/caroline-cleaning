import { clsx, type ClassValue } from "clsx"
import { twMerge } from "tailwind-merge"
import { format, isValid, parseISO } from "date-fns"
import { ptBR } from "date-fns/locale"

export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs))
}

export function formatCurrency(value: number) {
  return new Intl.NumberFormat("en-US", {
    style: "currency",
    currency: "USD",
  }).format(value)
}

const DATE_ALIASES: Record<string, string> = { short: "MMM d", long: "MMMM d, yyyy" }

// parseISO reads a date-only string as local midnight, so the day never shifts.
export function formatDate(date: string | Date, formatStr: string = "dd/MM/yyyy") {
  if (!date) return ""
  const d = typeof date === "string" ? parseISO(date) : date
  if (!isValid(d)) return ""
  return format(d, DATE_ALIASES[formatStr] ?? formatStr, { locale: ptBR })
}

/** Today's date (YYYY-MM-DD) in the business time zone, America/New_York. */
export function todayNY(now: Date = new Date()): string {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'America/New_York',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(now)
}

