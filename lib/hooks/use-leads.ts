'use client'

import { useState, useEffect, useCallback } from 'react'
import { createClient } from '@/lib/supabase/client'
import type { UnifiedLead, LeadFilters } from '@/types/leads'
import { fetchLeads } from '@/components/leads'

export function useLeads(filters: LeadFilters) {
  const [leads, setLeads] = useState<UnifiedLead[]>([])
  const [isLoading, setIsLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const supabase = createClient()

  const load = useCallback(async () => {
    setIsLoading(true)
    setError(null)

    try {
      const allLeads = await fetchLeads(supabase)

      setLeads(allLeads)
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to fetch leads')
      console.error('useLeads error:', err)
    } finally {
      setIsLoading(false)
    }
  }, [supabase])

  useEffect(() => {
    load()
  }, [load]) // NOTE: Filtering is client-side via filterLeads(), so we don't refetch on filter change

  return { leads, isLoading, error, refetch: load }
}
