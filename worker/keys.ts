// Same synchronous KV surface in the SQLite-backed objects and the six-step traversal.
export interface KV {
  get<T>(key: string): T | undefined;
  put<T>(key: string, value: T): void;
  delete(key: string): boolean;
  list<T>(options: {
    prefix: string;
    startAfter?: string;
    end?: string;
    reverse?: boolean;
    limit?: number;
  }): Iterable<[string, T]>;
}

export const minute = 60_000,
  day = 1_440 * minute;
// workerd can coalesce a re-arm with the alarm being delivered at the same
// millisecond. An already-due next page must have a distinct timestamp.
export const alarmTime = (due: number, now: number) => Math.max(due, now + 1);
export const serial = (n: number) => String(n).padStart(16, "0");
export const first = <T>(rows: Iterable<[string, T]>) =>
  rows[Symbol.iterator]().next().value as [string, T] | undefined;

export function expiring(kv: KV, key: string, value: unknown, until: number) {
  const old = kv.get<{ until: number }>(key);
  if (old) kv.delete(`expiry/${serial(old.until)}/${key}`);
  kv.put(key, { value, until });
  kv.put(`expiry/${serial(until)}/${key}`, key);
}

export function current<T>(kv: KV, key: string, now: number) {
  const row = kv.get<{ value: T; until: number }>(key);
  if (row && now < row.until) return row.value;
}

export function expire(kv: KV, now: number) {
  for (const [index, key] of [...kv.list<string>({ prefix: "expiry/", limit: 100 })]) {
    if (index > `expiry/${serial(now + 1)}`) break;
    kv.delete(index);
    if ((kv.get<{ until: number }>(key)?.until ?? Infinity) <= now) {
      if (key.startsWith("deleted/")) {
        const revision = Number(key.slice(8));
        kv.put("expired-through", Math.max(revision, kv.get<number>("expired-through") ?? 0));
      }
      if (key.startsWith("notice/")) {
        const serial = key.slice(7);
        kv.put("replay-floor", Math.max(Number(serial), kv.get<number>("replay-floor") ?? 0));
        const event = kv.get<{ conversation: string }>(`event/${serial}`);
        if (event) kv.delete(`detail/${event.conversation}/event/${serial}`);
        kv.delete(`event/${serial}`);
      }
      kv.delete(key);
    }
  }
  const next = first(kv.list({ prefix: "expiry/", limit: 1 }));
  return next && Number(next[0].split("/")[1]);
}

export function encode(bytes: ArrayBuffer) {
  return btoa(String.fromCharCode(...new Uint8Array(bytes)))
    .replaceAll("+", "-")
    .replaceAll("/", "_")
    .replace(/=+$/, "");
}
export const random = () => encode(crypto.getRandomValues(new Uint8Array(32)).buffer);
export const bytes = (text: string) => new TextEncoder().encode(text);
export const fingerprint = async (text: string) => encode(await crypto.subtle.digest("SHA-256", bytes(text)));
