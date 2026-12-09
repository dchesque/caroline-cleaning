'use client'

import { useState, useEffect, useCallback, useRef } from 'react'
import { ClientsTable, type Client } from '@/components/clientes/clients-table'
import { ClientsFilters } from '@/components/clientes/clients-filters'
import { ClientModal } from '@/components/clientes/client-modal'
import { Button } from '@/components/ui/button'
import { Plus } from 'lucide-react'
import { createClient } from '@/lib/supabase/client'
import { useAdminI18n } from '@/lib/admin-i18n/context'
import { clientSearchFilter } from '@/components/clientes/search-filter'

export default function ClientesPage() {
    const { t } = useAdminI18n()
    const clientsT = t('clients')

    const [isModalOpen, setIsModalOpen] = useState(false)
    const [clients, setClients] = useState<Client[]>([])
    const [isLoading, setIsLoading] = useState(true)
    const [loadFailed, setLoadFailed] = useState(false)
    const [filters, setFilters] = useState({
        search: '',
        status: 'all',
        sortBy: 'created_at',
        sortOrder: 'desc' as 'asc' | 'desc',
    })
    // the search box writes on every key; the list reads 300 ms after the last one
    const [search, setSearch] = useState('')
    useEffect(() => {
        const id = setTimeout(() => setSearch(filters.search), 300)
        return () => clearTimeout(id)
    }, [filters.search])
    const latestRequest = useRef(0)
    const supabase = createClient()

    const fetchClients = useCallback(async () => {
        const request = ++latestRequest.current
        setIsLoading(true)
        // Supabase returns at most 1000 rows per request: read page after page, or the customers past the first 1000 vanish from the list.
        const PAGE = 1000
        const searchFilter = clientSearchFilter(search)
        const rows: Client[] = []
        let failed = false
        for (let from = 0; ; from += PAGE) {
            let query = supabase.from('clientes').select('id, nome, telefone, status, frequencia, cidade').is('deleted_at', null)
            if (searchFilter) query = query.or(searchFilter)
            if (filters.status !== 'all') query = query.eq('status', filters.status)

            const { data, error } = await query
                .order(filters.sortBy, { ascending: filters.sortOrder === 'asc' })
                .order('id') // a fixed order between pages
                .range(from, from + PAGE - 1)
            // a newer read started (another key, filter or refresh): this one must not overwrite it
            if (request !== latestRequest.current) return
            if (error) {
                // A failed read is not "no customers": the admin would register the customer again.
                console.error('Error loading clients:', error.code)
                failed = true
                break
            }
            rows.push(...(data ?? []))
            if (!data || data.length < PAGE) break
        }
        setLoadFailed(failed)
        setClients(rows)
        setIsLoading(false)
    }, [supabase, search, filters.status, filters.sortBy, filters.sortOrder])

    useEffect(() => {
        fetchClients()
    }, [fetchClients])

    return (
        <div className="space-y-6">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                <div>
                    <h1 className="font-heading text-3xl text-foreground">{clientsT.title}</h1>
                    <p className="text-sm text-muted-foreground">{clientsT.subtitle}</p>
                </div>
                <Button onClick={() => setIsModalOpen(true)} className="gap-2 bg-[#C48B7F] hover:bg-[#A66D60]">
                    <Plus className="w-4 h-4" />
                    {clientsT.newClient}
                </Button>
            </div>

            <ClientsFilters filters={filters} onChange={setFilters} />
            {loadFailed && (
                <p role="alert" className="rounded-md border border-destructive/30 bg-destructive/10 p-3 text-sm text-destructive">
                    {clientsT.loadFailed}
                </p>
            )}
            <ClientsTable
                clients={clients}
                isLoading={isLoading}
                onRefresh={fetchClients}
            />
            <ClientModal
                open={isModalOpen}
                onOpenChange={setIsModalOpen}
                onSuccess={fetchClients}
            />
        </div>
    )
}
