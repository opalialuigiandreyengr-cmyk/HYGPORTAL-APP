const LEGACY_CACHE_PREFIX = 'hygportal-cache:';

// In-memory cache on Web: keeps tab switching instant without persisting stale DB records in localStorage.
const memoryCache = new Map<string, { value: unknown; updatedAt: number }>();

export async function initLocalCache() {
  // Clean up any legacy persistent cache entries left in localStorage from older builds.
  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      const keysToRemove: string[] = [];
      for (let i = 0; i < window.localStorage.length; i++) {
        const k = window.localStorage.key(i);
        if (k && (k.startsWith(LEGACY_CACHE_PREFIX) || k.startsWith('cache_'))) {
          keysToRemove.push(k);
        }
      }
      keysToRemove.forEach((k) => window.localStorage.removeItem(k));
    }
  } catch {
    // Ignore storage access errors (e.g., private browsing restrictions)
  }
}

export function clearLocalCacheMemory() {
  memoryCache.clear();
}

export async function setCacheJSON(key: string, value: unknown) {
  memoryCache.set(key, { value, updatedAt: Date.now() });
}

export async function getCacheJSON<T>(key: string, maxAgeMs?: number): Promise<T | null> {
  const entry = memoryCache.get(key);
  if (!entry) return null;
  if (maxAgeMs !== undefined && Date.now() - entry.updatedAt > maxAgeMs) {
    memoryCache.delete(key);
    return null;
  }
  return entry.value as T;
}

export async function removeCacheItem(key: string) {
  memoryCache.delete(key);
}

