import { NextResponse } from "next/server";
import type { NextRequest } from "next/server";

/**
 * Coming-soon lockdown (Next.js 16 Proxy)
 *
 * When COMING_SOON_MODE=1, we only allow:
 * - GET /coming-soon (landing page)
 * - /api/early-access (email signup)
 * - Next.js / static assets needed to render the landing page
 *
 * Everything else redirects back to /coming-soon.
 */
export function proxy(req: NextRequest) {
  const comingSoon = process.env.COMING_SOON_MODE === "1";
  const { pathname } = req.nextUrl;
  const secure = (response: NextResponse) => {
    response.headers.set("Permissions-Policy", pathname === "/staging/primary/scanner"
      ? "camera=(self), microphone=(), geolocation=(), browsing-topics=()"
      : "camera=(), microphone=(), geolocation=(), browsing-topics=()");
    if (pathname.startsWith("/primary/orders/") || pathname === "/primary/tickets" || pathname === "/staging/primary/scanner" || pathname === "/staging/primary/sales") {
      response.headers.set("Cache-Control", "private, no-store, no-cache, must-revalidate");
      response.headers.set("Pragma", "no-cache");
      response.headers.set("Expires", "0");
    }
    return response;
  };

  if (!comingSoon) return secure(NextResponse.next());

  // Ensure apex shows Coming Soon while keeping the real app homepage at /.
  if (pathname === "/") {
    const url = req.nextUrl.clone();
    url.pathname = "/coming-soon";
    return secure(NextResponse.rewrite(url));
  }

  // Allow the Coming Soon page itself.
  if (pathname === "/coming-soon") return secure(NextResponse.next());

  // Allow early-access signup API.
  if (pathname === "/api/early-access") return secure(NextResponse.next());

  // Allow assets required to render the landing page.
  if (
    pathname.startsWith("/_next/") ||
    pathname === "/favicon.ico" ||
    pathname === "/robots.txt" ||
    pathname === "/sitemap.xml" ||
    pathname.startsWith("/brand/") ||
    pathname.startsWith("/images/") ||
    pathname.startsWith("/fonts/")
  ) {
    return secure(NextResponse.next());
  }

  // Default: bounce everything back to the Coming Soon page.
  const url = req.nextUrl.clone();
  url.pathname = "/coming-soon";
  url.search = "";
  return secure(NextResponse.redirect(url, 307));
}

// Run on everything (we'll early-return for non-coming-soon mode).
export const config = {
  matcher: ["/:path*"],
};
