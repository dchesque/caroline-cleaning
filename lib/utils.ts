import { clsx, type ClassValue } from "clsx"
import { twMerge } from "tailwind-merge"

export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs))
}

// One formatter each, built once: building an Intl formatter costs ~50x a format() call.
const USD = new Intl.NumberFormat("en-US", {
  style: "currency",
  currency: "USD",
})

const NY_DAY = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'America/New_York',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
})

export function formatCurrency(value: number) {
  return USD.format(value)
}

/** Today's date (YYYY-MM-DD) in the business time zone, America/New_York. */
export function todayNY(now: Date = new Date()): string {
  return NY_DAY.format(now)
}

