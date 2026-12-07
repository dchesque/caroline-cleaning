// app/auth/callback/route.ts
// GET handler for the Supabase password-recovery email link.
//
// Flow:
//   1. User clicks the reset link in their email
//   2. Supabase redirects here with ?code=<PKCE>&next=<url>
//   3. We exchange the code for a recovery-scoped session (cookies set)
//   4. Redirect to `next` (usually /login?mode=new-password)
//
// On any failure, redirect to /login?error=recovery_expired so the
// login page can show a "your reset link expired" banner.

import { NextResponse, type NextRequest } from 'next/server'
import { createClient } from '@/lib/supabase/server'

export const runtime = 'nodejs'

export async function GET(request: NextRequest) {
  const { searchParams, origin: requestOrigin } = new URL(request.url)
  // Behind the proxy request.url is the container address (0.0.0.0:3000), so prefer the public URL.
  const origin = (process.env.NEXT_PUBLIC_APP_URL || requestOrigin).replace(/\/$/, '')
  const code = searchParams.get('code')
  const requested = searchParams.get('next')
  // Relative paths only: `//host` and `/\host` are treated as off-site by browsers.
  const next =
    requested && requested.startsWith('/') && !requested.startsWith('//') && !requested.startsWith('/\\')
      ? requested
      : '/admin'

  if (!code) {
    return NextResponse.redirect(`${origin}/login?error=recovery_expired`)
  }

  const supabase = await createClient()
  const { error } = await supabase.auth.exchangeCodeForSession(code)

  if (error) {
    return NextResponse.redirect(`${origin}/login?error=recovery_expired`)
  }

  return NextResponse.redirect(new URL(next, origin))
}
