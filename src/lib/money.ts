/**
 * Integer-cent currency helpers (eliminates IEEE-754 floating-point drift on orders & balances)
 * and bounded LRU Idempotency Cache for mutation safety.
 */

export function toCents(yuan: number): number {
  if (!Number.isFinite(yuan)) return 0;
  return Math.round(yuan * 100);
}

export function fromCents(cents: number): number {
  if (!Number.isFinite(cents)) return 0;
  return Math.round(cents) / 100;
}

export function addYuanExact(a: number, b: number): number {
  return fromCents(toCents(a) + toCents(b));
}

export function sumOrderItemsExact(items: ReadonlyArray<{ price: number; qty: number }>): {
  totalCents: number;
  totalYuan: number;
} {
  let totalCents = 0;
  for (let i = 0; i < items.length; i++) {
    const item = items[i];
    const qty = Number.isFinite(item.qty) && item.qty > 0 ? Math.round(item.qty) : 0;
    totalCents += toCents(item.price) * qty;
  }
  return {
    totalCents,
    totalYuan: fromCents(totalCents),
  };
}

export interface CachedIdempotentResponse {
  status: number;
  body: unknown;
  expiresAt: number;
}

export class BoundedIdempotencyStore {
  private readonly maxEntries: number;
  private readonly ttlMs: number;
  private readonly map = new Map<string, CachedIdempotentResponse>();

  constructor(maxEntries = 2000, ttlMs = 10 * 60_000) {
    this.maxEntries = Math.max(1, maxEntries);
    this.ttlMs = Math.max(1_000, ttlMs);
  }

  get(key: string, nowMs = Date.now()): CachedIdempotentResponse | null {
    const hit = this.map.get(key);
    if (!hit) return null;
    if (hit.expiresAt <= nowMs) {
      this.map.delete(key);
      return null;
    }
    // Refresh LRU order
    this.map.delete(key);
    this.map.set(key, hit);
    return hit;
  }

  set(key: string, status: number, body: unknown, nowMs = Date.now()): void {
    if (this.map.has(key)) {
      this.map.delete(key);
    } else if (this.map.size >= this.maxEntries) {
      const oldestKey = this.map.keys().next().value;
      if (oldestKey !== undefined) {
        this.map.delete(oldestKey);
      }
    }
    this.map.set(key, {
      status,
      body,
      expiresAt: nowMs + this.ttlMs,
    });
  }

  clear(): void {
    this.map.clear();
  }

  get size(): number {
    return this.map.size;
  }
}

export function normalizeIdempotencyKey(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  if (!trimmed || trimmed.length > 128) return null;
  if (!/^[a-zA-Z0-9._:-]+$/.test(trimmed)) return null;
  return trimmed;
}
