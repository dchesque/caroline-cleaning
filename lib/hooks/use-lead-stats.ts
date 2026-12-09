'use client'

import { useState, useEffect } from 'react'
import { createClient } from '@/lib/supabase/client'
import { CHAT_LEAD_STATUSES } from '@/components/leads/lead-helpers'
import type { LeadStats } from '@/types/leads'
import { todayNY } from '@/lib/utils'

export function useLeadStats() {
  const [stats, setStats] = useState<LeadStats | null>(null)
  const [isLoading, setIsLoading] = useState(true)
  const supabase = createClient()

  useEffect(() => {
    async function fetchStats() {
      setIsLoading(true)

      try {
        const today = todayNY()

        const [{ data: chatLeads }, { data: formLeads }, { data: chatConverted }] = await Promise.all([
          // Count chat leads
          supabase
            .from('clientes')
            .select('status, created_at')
            .in('status', CHAT_LEAD_STATUSES)
            .is('deleted_at', null),
          // Count form leads
          supabase
            .from('contact_leads')
            .select('status, created_at, cliente_id')
            .is('deleted_at', null),
          // A converted chat lead becomes an active client and leaves the lead statuses above.
          supabase
            .from('clientes')
            .select('id')
            .eq('status', 'ativo')
            .in('origem', ['lead_chat', 'chat_carol'])
            .is('deleted_at', null),
        ])
        // A client linked from a form lead is already counted by that form row.
        const linked = new Set((formLeads || []).map(l => l.cliente_id))

        const calculateStats = (): LeadStats => {
          const allLeads = [
            ...(chatLeads || []).map(l => ({ ...l, source: 'chat' })),
            ...(formLeads || []).map(l => ({ ...l, source: 'form' }))
          ]

          // Normalize status for consistent counting
          // chat: 'lead' → 'novo', 'lead_incomplete' → 'novo_incompleto'
          // form: 'novo' → 'novo', others already match
          return {
            total: allLeads.length,
            hoje: allLeads.filter(l => todayNY(new Date(l.created_at)) === today).length,
            novos: allLeads.filter(l =>
              l.status === 'novo' || l.status === 'novo_incompleto' ||
              l.status === 'lead' || l.status === 'lead_incomplete'
            ).length,
            contatados: allLeads.filter(l => l.status === 'contatado').length,
            convertidos:
              allLeads.filter(l => l.status === 'convertido').length +
              (chatConverted || []).filter(c => !linked.has(c.id)).length
          }
        }

        setStats(calculateStats())
      } catch (err) {
        console.error('useLeadStats error:', err)
      } finally {
        setIsLoading(false)
      }
    }

    fetchStats()
  }, [supabase])

  return { stats, isLoading }
}
