import { phoneSearchTerm } from '@/lib/formatters'

/**
 * The PostgREST `.or()` filter for a customer search by name or phone, or null when nothing searchable was typed.
 * Inside `.or()` a comma separates filters and parentheses group them, so they are taken out of the typed
 * text: with them the whole request fails and the list looks empty.
 */
export function clientSearchFilter(search: string): string | null {
  const clean = (text: string) => text.replace(/[,()"\\]/g, ' ').replace(/\s+/g, ' ').trim()
  const name = clean(search)
  if (!name) return null
  return `nome.ilike.%${name}%,telefone.ilike.%${clean(phoneSearchTerm(search))}%`
}
