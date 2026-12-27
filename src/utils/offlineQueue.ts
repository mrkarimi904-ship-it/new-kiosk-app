import {
  enqueueOfflineRetryEvent,
  pruneExpiredOfflineEvents,
  type OfflineRetryEvent,
  type OfflineRetryEventKind,
} from '../core/kioskLogic';

const STORAGE_KEY = 'dadban_offline_retry_queue_v1';

export function readOfflineRetryQueue(): OfflineRetryEvent[] {
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    const pruned = pruneExpiredOfflineEvents(parsed as OfflineRetryEvent[], Date.now());
    if (pruned.length !== parsed.length) {
      writeOfflineRetryQueue(pruned);
    }
    return pruned;
  } catch {
    return [];
  }
}

export function writeOfflineRetryQueue(items: OfflineRetryEvent[]): void {
  try {
    if (!items.length) {
      window.localStorage.removeItem(STORAGE_KEY);
      return;
    }
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(items));
  } catch {
    // ignore storage quota errors
  }
}

export function queueOfflineEvent(
  kind: OfflineRetryEventKind,
  id: string,
  payload: Record<string, unknown>
): void {
  const existing = readOfflineRetryQueue();
  const next = enqueueOfflineRetryEvent(existing, {
    id,
    kind,
    createdAtMs: Date.now(),
    payload,
  });
  writeOfflineRetryQueue(next);
}

export function clearOfflineEventById(id: string): void {
  const existing = readOfflineRetryQueue();
  const next = existing.filter((item) => item.id !== id);
  writeOfflineRetryQueue(next);
}

export function markOfflineEventAttemptFailed(id: string): void {
  const existing = readOfflineRetryQueue();
  const next = pruneExpiredOfflineEvents(
    existing.map((item) =>
      item.id === id ? { ...item, attempts: item.attempts + 1 } : item
    ),
    Date.now()
  );
  writeOfflineRetryQueue(next);
}
