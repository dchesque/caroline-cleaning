/**
 * The typed text as it may go inside a PostgREST `.or(...)` filter. There `,` `(` `)` `"` and `\` are syntax:
 * left in, the request fails and the list looks empty ("Silva, Maria", or a phone pasted as "(551) 389-7394").
 */
export function cleanSearchTerm(search: string): string {
    return search.replace(/[,()"\\]/g, ' ').replace(/\s+/g, ' ').trim()
}
