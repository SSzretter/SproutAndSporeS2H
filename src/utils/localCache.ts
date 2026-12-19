/**
 * Tiny bounded localStorage cache helper for downloaded external data (building footprints,
 * geocoding lookups, weather). Keeps storage capped so it never crowds out the simulation save,
 * and returns timestamps so callers can enforce TTLs and fall back to stale entries offline.
 */

export interface CachedRecord<T> {
  ts: number;
  data: T;
}

export function readLocalCache<T>(prefix: string, key: string): CachedRecord<T> | null {
  try {
    if (typeof localStorage === 'undefined') return null;
    const raw = localStorage.getItem(prefix + key);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as CachedRecord<T>;
    if (!parsed || typeof parsed.ts !== 'number' || !('data' in parsed)) return null;
    return parsed;
  } catch {
    return null;
  }
}

export function pruneLocalCache(prefix: string, maxEntries: number): void {
  try {
    if (typeof localStorage === 'undefined') return;
    const entries: Array<{ fullKey: string; ts: number }> = [];
    for (let i = 0; i < localStorage.length; i++) {
      const k = localStorage.key(i);
      if (!k || !k.startsWith(prefix)) continue;
      let ts = 0;
      try {
        const parsed = JSON.parse(localStorage.getItem(k) || '{}');
        if (typeof parsed.ts === 'number') ts = parsed.ts;
        else if (typeof parsed.fetchedAt === 'number') ts = parsed.fetchedAt;
      } catch {
        // corrupt entry gets evicted first (ts = 0)
      }
      entries.push({ fullKey: k, ts });
    }
    if (entries.length <= maxEntries) return;
    entries.sort((a, b) => a.ts - b.ts);
    const removeCount = entries.length - maxEntries;
    for (let i = 0; i < removeCount; i++) {
      localStorage.removeItem(entries[i].fullKey);
    }
  } catch {
    // ignore storage access errors
  }
}

export function writeLocalCache<T>(prefix: string, key: string, data: T, maxEntries: number): void {
  try {
    if (typeof localStorage === 'undefined') return;
    const payload: CachedRecord<T> = { ts: Date.now(), data };
    const fullKey = prefix + key;
    try {
      localStorage.setItem(fullKey, JSON.stringify(payload));
    } catch {
      // Storage tight: evict older entries under this prefix and retry once
      pruneLocalCache(prefix, Math.max(1, Math.floor(maxEntries / 2)));
      try {
        localStorage.setItem(fullKey, JSON.stringify(payload));
      } catch {
        return;
      }
    }
    pruneLocalCache(prefix, maxEntries);
  } catch {
    // ignore
  }
}
