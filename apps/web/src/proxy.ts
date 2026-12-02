import { NextRequest, NextResponse } from "next/server";

export function proxy(request: NextRequest) {
  const origin = request.headers.get("origin");
  if (request.method === "POST" && request.headers.has("next-action") && (!origin || origin === "null")) {
    return NextResponse.json(
      { error: "A trusted origin is required for this action." },
      { status: 403, headers: { "cache-control": "no-store" } },
    );
  }
  return NextResponse.next();
}

export const config = {
  matcher: ["/((?!_next/static|_next/image|favicon.ico).*)"],
};
