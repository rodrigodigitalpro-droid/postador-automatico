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

  return NextResponse.next();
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
  ],
};
