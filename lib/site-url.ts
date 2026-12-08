// Same fallback as app/(admin)/admin/contratos/[id]/actions.ts; read lazily so import never throws.
export function getSiteUrl(): string {
    return (process.env.NEXT_PUBLIC_APP_URL || 'https://chesquecleaning.com').replace(/\/+$/, '')
}
