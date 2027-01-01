import { same, verify, type Head, type Pending, type Report, type Restoration } from "./inventory.ts";
import { type KV, random } from "./keys.ts";
import { Store } from "./rules.ts";

interface Authority {
  start(bootstrap: boolean): Promise<Head>;
  apply(request: Pending): Promise<Head>;
  decisions(ids: string[]): Promise<Report>;
  revoked(id: string): Promise<boolean>;
  restoration(): Promise<Restoration | undefined>;
  restored(outcome: Restoration["outcome"], paired: string[]): Promise<void>;
}

// The mark is on disk before the outside list changes, and the list changes
// before the store goes back. A restart after any step can then tell what happened.
export async function leave(
  storage: { kv: KV; sync(): Promise<unknown> },
  authority: { rotate(restoration: Restoration): Promise<unknown> },
  restoration: Restoration,
  goBack: () => Promise<unknown>,
) {
  storage.kv.put("restoring", restoration.history);
  await storage.sync();
  await authority.rotate(restoration);
  await goBack();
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
    kv.put("started", now);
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
  // Counted with each page, so that a crash between pages does not lose the earlier ones.
  const counted = `kept/${remote.history}`;
  let startAfter: string | undefined;
  for (;;) {
    const page = [...kv.list({ prefix: "chat/", startAfter, limit: 100 })].map(([key]) => key);
    if (!page.length) break;
    const ids = page.map((key) => key.slice(5));
    const rows = verify(await authority.decisions(ids), remote, ids);
    storage.transactionSync(() => {
      const back = rows.filter(({ id, survivor }) => store.reconcile(id, survivor)).length;
      kv.put(counted, (kv.get<number>(counted) ?? 0) + back);
    });
    startAfter = page.at(-1);
  }
  if (!same(await authority.start(false), remote)) throw Error("Inventory changed during recovery");
  const restoration = await authority.restoration();
  // An image that still holds the mark never went back.
  const went = kv.get("restoring") !== remote.history;
  const paired = [...kv.list({ prefix: "phone/" })].map(([key]) => key.slice("phone/".length));
  await authority.restored({ went, kept: kv.get<number>(counted) ?? 0 }, paired);
  storage.transactionSync(() => {
    for (const key of ["pending", "restoring", counted]) kv.delete(key);
    // The owner's switch belongs to today, not to the moment that came back.
    if (restoration?.open !== undefined) kv.put("open", restoration.open);
    kv.put("head", remote);
  });
}
