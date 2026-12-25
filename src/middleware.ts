import { NextResponse, type NextRequest } from "next/server";

import { admit, sameOriginWrite } from "~/server/auth/hosts";
import { declaresOver, UNLOCK_BODY_BYTES } from "~/server/body";

const dev = process.env.NODE_ENV === "development";
const UNLOCK = /^\/api\/s\/[^/]+\/unlock$/;

/**
 * Answers only on LOCKBOX_ADMIN_URL and LOCKBOX_PUBLIC_URL, so Auth.js, which builds sign-in and callback
 * URLs from the forwarded host and scheme when AUTH_URL is unset, only ever sees those. A TLS proxy may
 * hand the container plain HTTP, so this also sets the scheme the browser used. The public URL
 * serves only the PIN pages. Every write here must come from the page's own origin.
 */
export function middleware(request: NextRequest) {
  const path = request.nextUrl.pathname;
  const admitted = admit(request.headers, path, dev);
  if ("refusal" in admitted) return admitted.refusal;
  const { origin } = admitted;
  if (!sameOriginWrite(request.method, request.headers, origin)) {
    return new NextResponse("Cross-origin write refused\n", { status: 403 });
  }
  if (UNLOCK.test(path) && declaresOver(request.headers, UNLOCK_BODY_BYTES))
    return NextResponse.json({ error: "too large" }, { status: 413 });
  const { host, protocol } = new URL(origin);
  const headers = new Headers(request.headers);
  headers.set("host", host);
  headers.set("x-forwarded-host", host);
  headers.set("x-forwarded-proto", protocol.slice(0, -1));
  return NextResponse.next({ request: { headers } });
}

// Everything but the readiness check, which Docker asks on 127.0.0.1, build assets, and the upload API.
// Next holds a copy of every body that passes through here, up to middlewareClientMaxBodySize. The upload
// API takes 20 MB, so it checks its host itself and the limit stays small for everyone else.
export const config = { runtime: "nodejs", matcher: ["/((?!api/healthz|api/shares$|_next/static).*)"] };
