import { NextRequest, NextResponse } from "next/server";

type Options = {
  /** Logical bucket name, e.g. "ai-support". */
  name: string;
  /** Max requests allowed inside the window. */
  limit: number;
  /** Window length in milliseconds. */
  windowMs: number;
};

type Bucket = { count: number; resetAt: number };

const memory = new Map<string, Bucket>();

function clientIp(req: NextRequest): string {
  const fwd = req.headers.get("x-forwarded-for") || "";
  const first = fwd.split(",")[0]?.trim();
  return first || req.headers.get("x-real-ip") || "unknown";
}

/**
 * Best-effort abuse protection for public API routes.
 *
 * - If UPSTASH_REDIS_REST_URL + UPSTASH_REDIS_REST_TOKEN are configured, counters are shared
 *   across serverless instances (accurate).
 * - Otherwise it falls back to a per-instance in-memory counter, which still throttles a single
 *   hot instance but is not a hard global guarantee.
 *
 * Fails open on limiter outages so a Redis hiccup can never take the API down.
 * Returns a 429 response when the limit is exceeded, otherwise null.
 */
export async function enforceRateLimit(
  req: NextRequest,
  opts: Options
): Promise<NextResponse | null> {
  const key = `${opts.name}:${clientIp(req)}`;

  const upstashUrl = process.env.UPSTASH_REDIS_REST_URL;
  const upstashToken = process.env.UPSTASH_REDIS_REST_TOKEN;

  let count: number;

  if (upstashUrl && upstashToken) {
    try {
      const res = await fetch(`${upstashUrl}/pipeline`, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${upstashToken}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify([
          ["INCR", key],
          ["PEXPIRE", key, String(opts.windowMs)],
        ]),
        cache: "no-store",
      });
      const data = (await res.json()) as Array<{ result?: number }>;
      count = Number(data?.[0]?.result ?? 1);
    } catch {
      return null;
    }
  } else {
    const now = Date.now();
    const bucket = memory.get(key);
    if (!bucket || bucket.resetAt <= now) {
      memory.set(key, { count: 1, resetAt: now + opts.windowMs });
      count = 1;
    } else {
      bucket.count += 1;
      count = bucket.count;
    }
    if (memory.size > 5000) {
      for (const [k, v] of memory) {
        if (v.resetAt <= now) memory.delete(k);
      }
    }
  }

  if (count > opts.limit) {
    return NextResponse.json(
      { success: false, message: "Too many requests. Please slow down and try again shortly." },
      { status: 429, headers: { "Retry-After": String(Math.ceil(opts.windowMs / 1000)) } }
    );
  }

  return null;
}
