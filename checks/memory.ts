import type { KV } from "../worker/keys.ts";
import { Inventory, type Pending } from "../worker/inventory.ts";
import { Store } from "../worker/rules.ts";
import { current } from "../worker/keys.ts";
import { recover } from "../worker/recovery.ts";

// The in-process traversal forks serialized KV values, never a second service.
export class Memory implements KV {
  rows = new Map<string, unknown>();
  copy() {
    const out = new Memory();
    out.rows = new Map(this.rows);
    return out;
  }
  get<T>(key: string) {
    return structuredClone(this.rows.get(key)) as T | undefined;
  }
  put<T>(key: string, value: T) {
    this.rows.set(key, structuredClone(value));
  }
  delete(key: string) {
    return this.rows.delete(key);
  }
  *list<T>({ prefix, startAfter, end, reverse, limit }: Parameters<KV["list"]>[0]): Iterable<[string, T]> {
    const names = [...this.rows.keys()]
      .filter((k) => k.startsWith(prefix) && (!startAfter || startAfter < k) && (!end || k < end))
      .sort();
    if (reverse) names.reverse();
    for (const k of names.slice(0, limit)) yield [k, this.get<T>(k)!];
  }
}
export function initial() {
  const kv = new Memory(),
    outside = new Memory();
  kv.put("open", true);
  kv.put("head", new Inventory(outside).start("launch"));
  for (const phone of ["p", "q"]) kv.put(`phone/${phone}`, true);
  return { kv, outside };
}
export function commit(store: Store, inventory: Inventory) {
  if (store.pending) store.finish(inventory.apply(store.pending));
}
export async function restart(kv: Memory, outside: Memory, now: number, calling = () => {}) {
  const inventory = new Inventory(outside);
  await recover(
    { kv, transactionSync: (fn) => fn() },
    {
      start: async () => (calling(), inventory.head()),
      apply: async (p: Pending) => (calling(), inventory.apply(p)),
      decisions: async (ids) => (calling(), inventory.decisions(ids)),
      revoked: async (phone) => (calling(), current(outside, `revoked/${phone}`, now) !== undefined),
      restoration: async () => (calling(), inventory.restoration()),
      restored: async (...outcome) => (calling(), inventory.restored(...outcome)),
    },
    now,
  );
}
