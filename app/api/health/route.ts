import { NextResponse } from 'next/server'
import { supabaseUrl, supabasePublishableKey } from '@/lib/supabase/keys'

// Força runtime Node.js
export const runtime = 'nodejs'

// Desabilita cache para health checks
export const dynamic = 'force-dynamic'

// Cheap on purpose: no outside call. It only checks the two values Next copies into the
// bundle at build time; an image built without them is dead even though the process is up.
export async function GET() {
    if (!supabaseUrl() || !supabasePublishableKey()) {
        return NextResponse.json({ status: 'unhealthy', reason: 'Build is missing NEXT_PUBLIC_SUPABASE_* values' }, { status: 503 })
    }
    return NextResponse.json({
        status: 'healthy',
        timestamp: new Date().toISOString(),
        uptime: process.uptime(),
    }, { status: 200 })
}
