-- Migration: Central de Leads
-- Adds columns for unified lead management
--
-- Safe to run on a database where some or all of these columns and indexes already exist
-- (the app code that uses them was deployed before this file was applied): every ADD COLUMN and
-- CREATE INDEX is IF NOT EXISTS, so a second run changes nothing. Run with psql -v ON_ERROR_STOP=1.

BEGIN;

-- 1. mensagem field for contact form
ALTER TABLE public.contact_leads
ADD COLUMN IF NOT EXISTS mensagem TEXT;

-- 2. data_retorno for follow-up scheduling
ALTER TABLE public.contact_leads
ADD COLUMN IF NOT EXISTS data_retorno DATE;

ALTER TABLE public.clientes
ADD COLUMN IF NOT EXISTS data_retorno DATE;

-- 3. contacted_at tracking for chat leads
ALTER TABLE public.clientes
ADD COLUMN IF NOT EXISTS contacted_at TIMESTAMPTZ;

-- 4. Soft delete support
ALTER TABLE public.contact_leads
ADD COLUMN IF NOT EXISTS deleted_at TIMESTAMPTZ;

ALTER TABLE public.clientes
ADD COLUMN IF NOT EXISTS deleted_at TIMESTAMPTZ;

-- 5. Performance indexes
CREATE INDEX IF NOT EXISTS idx_contact_leads_deleted_at ON public.contact_leads(deleted_at);
CREATE INDEX IF NOT EXISTS idx_contact_leads_data_retorno ON public.contact_leads(data_retorno);
CREATE INDEX IF NOT EXISTS idx_clientes_deleted_at ON public.clientes(deleted_at) WHERE deleted_at IS NULL;
CREATE INDEX IF NOT EXISTS idx_clientes_data_retorno ON public.clientes(data_retorno);
CREATE INDEX IF NOT EXISTS idx_clientes_contacted_at ON public.clientes(contacted_at);

DO $$
BEGIN
  ASSERT (SELECT count(*) FROM information_schema.columns
           WHERE table_schema = 'public'
             AND ((table_name = 'contact_leads' AND column_name = 'mensagem'     AND data_type = 'text')
               OR (table_name = 'contact_leads' AND column_name = 'data_retorno' AND data_type = 'date')
               OR (table_name = 'contact_leads' AND column_name = 'deleted_at'   AND data_type = 'timestamp with time zone')
               OR (table_name = 'clientes'      AND column_name = 'data_retorno' AND data_type = 'date')
               OR (table_name = 'clientes'      AND column_name = 'contacted_at' AND data_type = 'timestamp with time zone')
               OR (table_name = 'clientes'      AND column_name = 'deleted_at'   AND data_type = 'timestamp with time zone'))) = 6,
         'one of the six lead-hub columns is missing or has another type';
  ASSERT (SELECT count(*) FROM pg_indexes
           WHERE schemaname = 'public'
             AND indexname IN ('idx_contact_leads_deleted_at', 'idx_contact_leads_data_retorno',
                               'idx_clientes_deleted_at', 'idx_clientes_data_retorno', 'idx_clientes_contacted_at')) = 5,
         'one of the five lead-hub indexes is missing';
END $$;

COMMIT;
