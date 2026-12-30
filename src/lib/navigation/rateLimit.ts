import type { NextRequest } from "next/server";

/**
 * Bounded per-instance burst rate limiter & request-body size guard for /api/navigation/*.
 *
 * Important limitation:
 *   This protects a single Node.js process against burst abuse and tests without external credentials,
 *   but does NOT replace distributed cross-instance / edge WAF rate limiting (Q7 / ADR 0009 D8) in
 *   multi-region serverless deployments. Always paired with the shared `rateLimiter` interface.
 */

export const MAX_NAVIGATION_BODY_BYTES = 4096;

type Bucket = { count: number; resetAtMs: number };

export class InMemoryBurstLimiter {
  private readonly buckets = new Map<string, Bucket>();

  constructor(
    private readonly limit: number,
    private readonly windowMs: number,
    private readonly maxKeys: number = 5000,
  ) {}

  check(key: string, nowMs: number = Date.now()): { allowed: boolean; retryAfterS: number } {
    const existing = this.buckets.get(key);
    if (!existing || nowMs >= existing.resetAtMs) {
      if (this.buckets.size >= this.maxKeys) {
        // Evict oldest entry (Map preserves insertion order)
        const firstKey = this.buckets.keys().next().value;
        if (firstKey !== undefined) this.buckets.delete(firstKey);
      }
      this.buckets.set(key, { count: 1, resetAtMs: nowMs + this.windowMs });
      return { allowed: true, retryAfterS: 0 };
    }
    if (existing.count >= this.limit) {
      return { allowed: false, retryAfterS: Math.max(1, Math.ceil((existing.resetAtMs - nowMs) / 1000)) };
    }
    existing.count += 1;
    return { allowed: true, retryAfterS: 0 };
  }

  reset(): void {
    this.buckets.clear();
  }
}

export const navigationRouteBurstLimiter = new InMemoryBurstLimiter(30, 60_000);
export const navigationSearchBurstLimiter = new InMemoryBurstLimiter(45, 60_000);

export type BoundedJsonResult =
  | { ok: true; data: unknown }
  | { ok: false; status: 400 | 413; message: string };

/** Reads and parses a JSON request body while strictly bounding byte length to prevent memory abuse. */
export async function readBoundedJsonBody(
  req: NextRequest,
  maxBytes: number = MAX_NAVIGATION_BODY_BYTES,
): Promise<BoundedJsonResult> {
  const lenHeader = req.headers.get("content-length");
  if (lenHeader !== null) {
    const declared = Number(lenHeader);
    if (Number.isFinite(declared) && declared > maxBytes) {
      return { ok: false, status: 413, message: "Request body too large" };
    }
  }

  let rawText: string;
  try {
    rawText = await req.text();
  } catch {
    return { ok: false, status: 400, message: "Unable to read request body" };
  }

  if (new TextEncoder().encode(rawText).byteLength > maxBytes) {
    return { ok: false, status: 413, message: "Request body too large" };
  }

  try {
    return { ok: true, data: JSON.parse(rawText) };
  } catch {
    return { ok: false, status: 400, message: "Invalid JSON body" };
  }
}

/** Validates an upstream provider base URL against SSRF credential injection and cloud link-local metadata hosts. */
export function parseSafeProviderBaseUrl(raw: string | undefined): string | null {
  if (!raw || !raw.trim()) return null;
  try {
    const u = new URL(raw.trim());
    if (u.protocol !== "http:" && u.protocol !== "https:") return null;
    if (u.username || u.password) return null;
    const host = u.hostname.toLowerCase();
    // Block cloud metadata & link-local addresses while keeping localhost/127.0.0.1 usable for self-hosted engines
    if (
      host === "169.254.169.254" ||
      host.startsWith("169.254.") ||
      host === "metadata.google.internal" ||
      host === "metadata" ||
      host.startsWith("[fe80:") ||
      host.startsWith("fe80:")
    ) {
      return null;
    }
    return u.toString().replace(/\/$/, "");
  } catch {
    return null;
  }
}
