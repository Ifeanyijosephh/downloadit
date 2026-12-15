import { randomUUID } from 'node:crypto';

// Bound both the lifetime and number of unclaimed downloads and signed metadata.
function temporaryStore<T>(limit: number, ttl: number, dispose?: (item: T) => void) {
  const items = new Map<string, { item: T; timer: NodeJS.Timeout }>();
  function take(key: string) {
    const entry = items.get(key);
    if (!entry) return;
    clearTimeout(entry.timer);
    items.delete(key);
    return entry.item;
  }
  function expire(key: string) {
    const item = take(key);
    if (item) dispose?.(item);
  }
  function put(item: T, lifetime = ttl) {
    if (items.size >= limit) expire(items.keys().next().value!);
    const key = randomUUID();
    items.set(key, { item, timer: setTimeout(() => expire(key), lifetime).unref() });
    return key;
  }
  return { put, take, peek: (key: string) => items.get(key)?.item };
}

export function createPreparationStore() {
  return {
    metadata: temporaryStore<{ url: string; json: string }>(16, 60_000),
    files: temporaryStore<{ path: string; name: string; cleanup: () => void }>(8, 120_000, f => f.cleanup()),
  };
}
export type PreparationStore = ReturnType<typeof createPreparationStore>;

// Aggregate exact byte sizes across separate video and audio tracks. An unknown
// total stays unknown until the engine supplies a reliable size.
export function progressReader() {
  let sizes: number[] = [];
  let completed = 0;
  return (line: string) => {
    if (line.startsWith('sizes ')) {
      try {
        const parsed = JSON.parse(line.slice(6));
        sizes = Array.isArray(parsed) ? parsed : [];
      } catch { sizes = []; }
      completed = 0;
      return;
    }
    if (line.startsWith('processing ')) return { stage: 'processing' };
    const match = /^bytes (downloading|finished) (\d+) (\d+|NA)$/.exec(line);
    if (!match) return;
    const bytes = Number(match[2]);
    const size = Number(match[3]);
    if (size > 0) sizes[completed] = size;
    const received = sizes.slice(0, completed).reduce((a, b) => a + b, 0) + bytes;
    const total = sizes.length && sizes.every(n => Number.isSafeInteger(n) && n > 0)
      ? sizes.reduce((a, b) => a + b, 0) : null;
    if (match[1] === 'finished') sizes[completed++] = bytes;
    return { stage: 'fetching', received, total: total && total >= received ? total : null };
  };
}
