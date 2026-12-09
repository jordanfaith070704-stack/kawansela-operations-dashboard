import type { NextRequest } from 'next/server'
import { updateSession } from '@/lib/supabase/proxy'

export async function proxy(request: NextRequest) { return updateSession(request) }

export const config = {
  matcher: ['/((?!_next/static|_next/image|favicon.ico|panduan/[^/]+\\.mp4$|.*\\.(?:svg|png|jpg|jpeg|gif|webp)$).*)'],
}
