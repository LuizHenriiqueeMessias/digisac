import { createServerClient } from '@supabase/ssr'
import { NextResponse, type NextRequest } from 'next/server'

export async function updateSession(request: NextRequest) {
  const { pathname } = request.nextUrl

  if (pathname.startsWith('/api/integrations/')) {
    return NextResponse.next({ request })
  }

  let response = NextResponse.next({ request })

  const supabase = createServerClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
    {
      cookies: {
        getAll() {
          return request.cookies.getAll()
        },
        setAll(cookiesToSet) {
          cookiesToSet.forEach(({ name, value }) =>
            request.cookies.set(name, value)
          )
          response = NextResponse.next({ request })
          cookiesToSet.forEach(({ name, value, options }) =>
            response.cookies.set(name, value, options)
          )
        },
      },
    }
  )

  const { data: { user } } = await supabase.auth.getUser()

  // API routes handle their own auth, but still benefit from session refresh above.
  if (pathname.startsWith('/api/')) {
    return response
  }

  if (!user && pathname === '/login' && request.nextUrl.searchParams.get('redirect') === '/') {
    return NextResponse.redirect(new URL('/login', request.url))
  }

  // Unauthenticated: redirect to login (preserve intended destination)
  if (!user && pathname !== '/login') {
    const loginUrl = new URL('/login', request.url)
    if (pathname !== '/') {
      loginUrl.searchParams.set('redirect', `${pathname}${request.nextUrl.search}`)
    }
    return NextResponse.redirect(loginUrl)
  }

  // Authenticated user on /login: redirect to /inbox
  if (user && pathname === '/login') {
    return NextResponse.redirect(new URL('/inbox', request.url))
  }

  return response
}
