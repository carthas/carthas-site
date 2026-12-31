import { same, verify, type Head, type Pending, type Report } from "./inventory.ts";
import { type KV, random } from "./keys.ts";
import { Store } from "./rules.ts";

interface Authority {
  start(bootstrap: boolean): Promise<Head>;
  apply(request: Pending): Promise<Head>;
  decisions(ids: string[]): Promise<Report>;
  revoked(id: string): Promise<boolean>;
}

// The outside epoch changes before a restore. A journal in the restored image
// must not replay an old ownership change, pairing or deletion in the new epoch.
export async function recover(
  storage: { kv: KV; transactionSync<T>(fn: () => T): T },
  authority: Authority,
  now: number,
) {
  const { kv } = storage;
  const local = kv.get<Head>("head");
  const remote = await authority.start(!local);
  if (!local && remote.revision === 0) {
    kv.put("head", remote);
    return;
  }
  const store = new Store(kv, now, random());
  if (local?.history === remote.history) {
    const pending = store.pending;
    if (pending) {
      const head = await authority.apply(pending);
      storage.transactionSync(() => store.finish(head));
      return { store, change: pending.change };
    }
    if (!same(local, remote)) throw Error("Inventory revision mismatch");
    return;
  }
  if (!local || local.revision >= remote.revision) throw Error("Unverified recovery image");
  kv.delete("pair-link");
  for (const prefix of ["proof/", "phone/"]) {
    for (const [key] of [...kv.list({ prefix })]) {
      if (prefix === "proof/" || (await authority.revoked(key.slice(prefix.length)))) kv.delete(key);
    }
  }
  let startAfter: string | undefined;
  for (;;) {
    const page = [...kv.list({ prefix: "chat/", startAfter, limit: 100 })].map(([key]) => key);
    if (!page.length) break;
    const ids = page.map((key) => key.slice(5));
    const rows = verify(await authority.decisions(ids), remote, ids);
    storage.transactionSync(() => {
      for (const { id, survivor } of rows) store.reconcile(id, survivor);
    });
    startAfter = page.at(-1);
  }
  if (!same(await authority.start(false), remote)) throw Error("Inventory changed during recovery");
  storage.transactionSync(() => {
    kv.delete("pending");
    kv.put("head", remote);
  });
}
