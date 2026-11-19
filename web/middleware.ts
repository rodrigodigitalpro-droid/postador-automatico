import { getSessionCookie } from "better-auth/cookies";
import { NextRequest, NextResponse } from "next/server";

export function middleware(request: NextRequest) {
  const sessionCookie = getSessionCookie(request);

  if (!sessionCookie) {
    const url = request.nextUrl.clone();
    const redirectTo = request.nextUrl.pathname;
    url.pathname = "/login";
    url.searchParams.set("redirect", redirectTo);
    return NextResponse.redirect(url);
  }

  // M-148 — repassa a rota atual pro layout do dashboard (layouts server não
  // enxergam o pathname): é o que permite a SUSPENSÃO imediata por falta de
  // plano com allowlist (/billing e /perfil seguem acessíveis pra reativar).
  const requestHeaders = new Headers(request.headers);
  requestHeaders.set("x-pathname", request.nextUrl.pathname);
  return NextResponse.next({ request: { headers: requestHeaders } });
}

export const config = {
  matcher: [
    "/dashboard/:path*",
    "/onboarding/:path*",
    "/settings/:path*",
    "/calendar/:path*",
    "/billing/:path*",
    "/history/:path*",
    "/perfil/:path*",
    "/admin/:path*",
    // M-148 — rotas do estúdio que nasceram DEPOIS do matcher e ficavam fora
    // do redirect otimista de login e do x-pathname da suspensão.
    "/radar/:path*",
    "/roteiros/:path*",
    "/strategy/:path*",
    "/insights/:path*",
    // W-47 — /engajar estava fora: o x-pathname chegava do CLIENTE e um valor
    // forjado (/billing) furava a suspensão no layout. O Next exige matcher
    // LITERAL estático; o espelho reutilizável é PROTECTED_ROUTE_PREFIXES em
    // lib/protected-routes.ts (o teste lib/middleware-matcher.test.ts trava os
    // dois em sincronia e exige toda pasta de app/(dashboard) coberta).
    "/engajar/:path*",
  ],
};
