import { type NextRequest, NextResponse } from "next/server";
import { LOCALE_HEADER, type Locale } from "@/lib/site";

// Limit locale handling to pages, including reader paths with file extensions.
export const config = {
  matcher: [
    "/",
    "/directory",
    "/search",
    "/gallery/:path*",
    "/file/:path*",
    "/zh/:path*",
  ],
};

/** The shared root layout needs the route language before rendering any HTML. */
export function proxy(request: NextRequest) {
  const locale: Locale =
    request.nextUrl.pathname.split("/", 2)[1] === "zh" ? "zh" : "en";
  const headers = new Headers(request.headers);
  // Overwrite client input and leave the encoded archive path untouched.
  headers.set(LOCALE_HEADER, locale);
  return NextResponse.next({ request: { headers } });
}
