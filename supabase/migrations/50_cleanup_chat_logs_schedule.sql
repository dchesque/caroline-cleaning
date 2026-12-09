-- NOT APPLIED. Written, never run (no Postgres on the machine that wrote it): dry-run it first.
--
-- Schedules the 90-day cleanup of chat_logs inside Postgres, with pg_cron. The rule is the one the app already
-- states in app/api/cron/cleanup-logs/route.ts and in the header of lib/services/chat-logger.ts, but no
-- migration schedules that route, so chat_logs would grow without end (each lead-mode assistant row stores the
-- whole system prompt).
--
-- CHECK FIRST (SQL editor, read only):
--   select jobname, schedule, command from cron.job;
-- If a job that already cleans chat_logs is there (or n8n / another scheduler calls /api/cron/cleanup-logs
-- every day), do NOT apply this file: two cleanups are harmless but pointless.
--
-- What it does
-- 1. Stops with a clear message, before changing anything, if pg_cron is not enabled (Dashboard > Database >
--    Extensions > pg_cron).
-- 2. Removes the job 'cleanup-chat-logs-daily' if it exists, then schedules it again (safe to re-run).
-- 3. The job runs at 08:30 UTC (03:30 or 04:30 in New York) and deletes chat_logs rows older than 90 days. The
--    DELETE runs inside Postgres: no HTTP call, no domain, no secret. It uses idx_chat_logs_created.
-- The first run deletes every row older than 90 days in one statement. To undo: select cron.unschedule('cleanup-chat-logs-daily');

BEGIN;

DO $$
BEGIN
  IF to_regnamespace('cron') IS NULL THEN
    RAISE EXCEPTION 'pg_cron is not enabled: enable the pg_cron extension (Dashboard > Database > Extensions), then run this file again';
  END IF;
END $$;

SELECT cron.unschedule(jobid) FROM cron.job WHERE jobname = 'cleanup-chat-logs-daily';

SELECT cron.schedule(
  'cleanup-chat-logs-daily',
  '30 8 * * *',
  $job$DELETE FROM public.chat_logs WHERE created_at < now() - interval '90 days'$job$
);

DO $$
BEGIN
  ASSERT (SELECT count(*) FROM cron.job WHERE jobname = 'cleanup-chat-logs-daily' AND active) = 1,
    'cleanup-chat-logs-daily is not scheduled exactly once';
  ASSERT (SELECT count(*) FROM cron.job
           WHERE jobname = 'cleanup-chat-logs-daily' AND schedule = '30 8 * * *'
             AND command LIKE '%public.chat_logs%' AND command LIKE '%90 days%') = 1,
    'cleanup-chat-logs-daily exists with another schedule or command';
END $$;

COMMIT;
