import { updateSession } from '@/lib/supabase/middleware'
import type { NextRequest } from 'next/server'

export async function proxy(request: NextRequest) {
  return await updateSession(request)
}

export const config = {
  matcher: [
    /*
     * Match application routes, but skip static assets, Next internals and
     * service-to-service integrations that do not use browser sessions.
     */
    '/((?!api/integrations|_next/static|_next/image|favicon.ico|sw\\.js|.*\\.(?:css|gif|ico|jpg|jpeg|js|json|png|svg|txt|webmanifest|webp|woff|woff2)$).*)',
  ],
}
