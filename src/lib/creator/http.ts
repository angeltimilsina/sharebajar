import "server-only";
import { NextResponse } from "next/server";
import { UpstreamError } from "@/lib/server/http";
import { crossSiteRejection } from "@/lib/server/guard";
import { clientIp, rateLimit } from "@/lib/server/ratelimit";
import { log } from "@/lib/server/log";
import { ValidationError } from "./model";
import { CreatorError } from "./store";

/**
 * Wraps Creator Program handlers: same-site check on writes, per-IP rate
 * limit, and consistent JSON errors (validation 400, auth 401/403, conflicts
 * 409, unreachable chains 503 — never a fabricated success).
 */
export async function handle<T>(req: Request, fn: () => Promise<T>, opts: { write?: boolean; limit?: number } = {}) {
  if (opts.write) { const blocked = crossSiteRejection(req); if (blocked) return blocked; }
  const rl = rateLimit(`creator:${opts.write ? "w" : "r"}:${clientIp(req)}`, opts.limit ?? (opts.write ? 30 : 120), opts.limit ?? (opts.write ? 30 : 120));
  if (!rl.ok) return NextResponse.json({ error: "Too many requests. Wait a minute." }, { status: 429, headers: { "retry-after": String(rl.retryAfter) } });
  try {
    const data = await fn();
    return NextResponse.json(data ?? { ok: true }, { headers: { "cache-control": "no-store" } });
  } catch (e) {
    if (e instanceof ValidationError) return NextResponse.json({ error: e.message }, { status: 400 });
    if (e instanceof CreatorError) return NextResponse.json({ error: e.message }, { status: e.status });
    const msg = String((e as Error)?.message ?? e);
    if (e instanceof UpstreamError || /fetch failed|timeout|ECONNREFUSED|HTTP request failed|RPC/i.test(msg)) {
      return NextResponse.json({ error: "The blockchain network is unreachable right now. Nothing was changed; try again shortly." }, { status: 503 });
    }
    log("error", "creator api error", { error: msg.slice(0, 300) });
    return NextResponse.json({ error: "Something went wrong. Nothing was changed." }, { status: 500 });
  }
}

export const body = async (req: Request) => ((await req.json().catch(() => null)) ?? {}) as Record<string, unknown>;
