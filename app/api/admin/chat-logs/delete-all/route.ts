// app/api/admin/chat-logs/delete-all/route.ts
import { NextRequest, NextResponse } from 'next/server'
import { requireAdmin, createAdminClient } from '@/lib/supabase/server'
import { logger } from '@/lib/logger'
import { toTimestampBounds } from '@/lib/date-range'

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/

function isRealDate(s: string | null): s is string {
  if (!s || !DATE_RE.test(s)) return false
  const d = new Date(`${s}T00:00:00.000Z`)
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === s
}

// Deletes only the logs inside ?from=YYYY-MM-DD&to=YYYY-MM-DD (New York days, both required).
export async function DELETE(req: NextRequest) {
  try {
    const session = await requireAdmin()
    if (!session) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }
    const { user } = session

    const { searchParams } = new URL(req.url)
    const from = searchParams.get('from')
    const to = searchParams.get('to')
    if (!isRealDate(from) || !isRealDate(to) || from > to) {
      return NextResponse.json({ error: 'from and to (YYYY-MM-DD, from <= to) are required' }, { status: 400 })
    }

    // from/to are New York calendar days: [NY midnight of from, NY midnight after to)
    const bounds = toTimestampBounds({ start: from, end: to })

    const { data, error } = await createAdminClient()
      .from('chat_logs')
      .delete()
      .gte('created_at', bounds.from)
      .lt('created_at', bounds.to)
      .select('id')

    if (error) {
      logger.error('[chat-logs] delete-all error', { error: error.message })
      return NextResponse.json({ error: 'Failed to delete logs' }, { status: 500 })
    }

    const deleted = data?.length ?? 0
    logger.info('[chat-logs] delete-all success', { deleted, from, to, userId: user.id })

    return NextResponse.json({ success: true, deleted })
  } catch (error) {
    logger.error('[chat-logs] delete-all exception', { error: error instanceof Error ? error.message : String(error) })
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 })
  }
}
