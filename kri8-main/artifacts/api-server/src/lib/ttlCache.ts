interface TtlCacheOptions {
  ttlMs: number;
  maxEntries: number;
  now?: () => number;
}

/**
 * Small in-process cache for expensive provider reads. Concurrent loads of one
 * key share a single call, failures are never cached, and the oldest entry is
 * evicted once `maxEntries` is reached.
 */
export function createTtlCache<T>({ ttlMs, maxEntries, now = Date.now }: TtlCacheOptions) {
  const entries = new Map<string, { value: T; expiresAt: number }>();
  const inFlight = new Map<string, Promise<T>>();

  return {
    async getOrLoad(key: string, load: () => Promise<T>): Promise<T> {
      const cached = entries.get(key);
      if (cached && cached.expiresAt > now()) return cached.value;
      entries.delete(key);

      const pending = inFlight.get(key);
      if (pending) return pending;

      const promise = load()
        .then((value) => {
          const oldest = entries.size >= maxEntries ? entries.keys().next().value : undefined;
          if (oldest !== undefined) entries.delete(oldest);
          entries.set(key, { value, expiresAt: now() + ttlMs });
          return value;
        })
        .finally(() => inFlight.delete(key));
      inFlight.set(key, promise);
      return promise;
    },
  };
}
