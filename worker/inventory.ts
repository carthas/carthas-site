import { current, day, expiring, serial, type KV } from "./keys.ts";

export type Ownership = { generation: number; answered_by: "answerer" | "ai-agent" };
export type Survivor = (({ scope: "keep"; key: string } & Ownership) | { scope: "summary-only" }) & {
  withdrawn?: number;
};
export type Deletion = {
  id: string;
  key?: string;
  call: string;
  owner: boolean;
  n: number;
  summary: boolean;
  at: number;
};
export type Change =
  | { action: "register"; id: string; key: string }
  | { action: "withdraw"; id: string; summary: boolean }
  | { action: "ownership"; id: string; ownership: Ownership }
  | { action: "erase"; deletion: Deletion }
  | { action: "revoke"; phone: string; name: string; at: number; proof?: string };
type Revocation = { name: string; at: number; proof?: string; empty?: number; dropped?: boolean };
export type Head = { history: string; revision: number; operation: string };
// The outcome of the latest restore. It has none until the chat store has reconciled.
export type Restoration = {
  history: string;
  time: number;
  at: number;
  open?: boolean;
  /** The phones paired just before it, until the outcome says which of them it dropped. */
  phones?: { id: string; name: string }[];
  outcome?: { went: boolean; kept: number };
};
export type Pending = { base: Head; operation: string; change: Change };
export type Decision = { id: string; survivor: Survivor | null };
export type Report = { head: Head; rows: Decision[] };

export function same(a: Head, b: Head) {
  return a.history === b.history && a.revision === b.revision && a.operation === b.operation;
}

export function verify(report: Report, head: Head, ids: string[]) {
  if (
    !report?.head ||
    !same(report.head, head) ||
    report.rows?.length !== ids.length ||
    ids.some((id, i) => {
      const row = report.rows[i];
      return (
        row?.id !== id ||
        (row.survivor?.withdrawn !== undefined &&
          (!Number.isSafeInteger(row.survivor.withdrawn) ||
            row.survivor.withdrawn < 1 ||
            row.survivor.withdrawn > head.revision)) ||
        !(
          row.survivor === null ||
          row.survivor?.scope === "summary-only" ||
          (row.survivor?.scope === "keep" &&
            row.survivor.key &&
            Number.isSafeInteger(row.survivor.generation) &&
            ["ai-agent", "answerer"].includes(row.survivor.answered_by))
        )
      );
    })
  )
    throw Error("Unverified inventory");
  return report.rows;
}

// Only the private object binding can certify absence. A lost outside store must
// not silently become an empty, authoritative inventory for an existing history.
export class Inventory {
  kv: KV;
  constructor(kv: KV) {
    this.kv = kv;
  }
  head() {
    const head = this.kv.get<Head>("head");
    if (!head) throw Error("No inventory");
    return head;
  }
  start(history?: string) {
    if (history && !this.kv.get("head")) this.kv.put("head", { history, revision: 0, operation: history });
    return this.head();
  }
  rotate(restoration: Restoration) {
    const { history } = restoration;
    const head = { history, revision: this.head().revision + 1, operation: history };
    this.kv.put("head", head);
    this.kv.put("restoration", restoration);
    return head;
  }
  restoration() {
    return this.kv.get<Restoration>("restoration");
  }
  // A dropped phone counts as unpaired. Otherwise a second restore, to a moment
  // the first one discarded, would let it in again and nobody could prevent that.
  restored(outcome: Restoration["outcome"], paired: string[]) {
    const { phones = [], ...restoration } = this.restoration()!;
    const { at } = restoration;
    for (const { id, name } of phones)
      if (!paired.includes(id))
        expiring(this.kv, `revoked/${id}`, { name, at, dropped: true } satisfies Revocation, at + 60 * day);
    this.kv.put("restoration", { ...restoration, outcome });
  }
  decisions(ids: string[]): Report {
    if (ids.length > 100) throw Error("Oversized decision page");
    return {
      head: this.head(),
      rows: ids.map((id) => ({ id, survivor: this.kv.get<Survivor>(`item/${id}`) ?? null })),
    };
  }
  lookup(key: string, now: number) {
    return {
      head: this.head(),
      id: this.kv.get<string>(`key/${key}`) ?? null,
      receipt: current<Deletion>(this.kv, `receipt/${key}`, now),
    };
  }
  ownerReceipt(id: string, now: number) {
    return current<number>(this.kv, `owner/${id}`, now);
  }
  removals(after: Head, now: number) {
    const head = this.head();
    const floor = this.kv.get<number>("expired-through") ?? 0;
    if (
      after.history !== head.history ||
      !Number.isSafeInteger(after.revision) ||
      after.revision < floor ||
      after.revision > head.revision
    )
      return { reconcile: true } as const;
    const changes = [
      ...this.kv.list<{ value: Deletion; until: number }>({
        prefix: "deleted/",
        startAfter: `deleted/${serial(after.revision)}`,
        limit: 101,
      }),
    ];
    if (changes.some(([, row]) => row.until <= now)) return { reconcile: true } as const;
    const rows = changes.slice(0, 100).map(([key, { value: d }]) => ({
      revision: Number(key.slice(8)),
      id: d.id,
      scope: d.summary ? "summary-only" : "remove-all",
    }));
    return { reconcile: false, head, rows, more: changes.length > 100 } as const;
  }
  emptied(phone: string, proof: string, now: number) {
    const key = `revoked/${phone}`;
    const entry = current<Revocation>(this.kv, key, now);
    if (!entry?.proof || entry.proof !== proof) return false;
    if (!entry.empty) expiring(this.kv, key, { ...entry, empty: now }, entry.at + 60 * day);
    return true;
  }
  // A phone that unpaired itself was sent no receipt, so nobody can say it is empty.
  unpaired(now: number) {
    return [...this.kv.list<{ value: Revocation; until: number }>({ prefix: "revoked/" })]
      .filter(([, row]) => now < row.until)
      .map(([key, { value }]) => ({
        id: key.slice("revoked/".length),
        name: value.name,
        at: value.at,
        empty: value.empty,
        dropped: value.dropped,
        itself: !value.proof && !value.dropped,
      }))
      .sort((a, b) => b.at - a.at);
  }
  apply({ base, operation, change }: Pending) {
    const h = this.head();
    if (h.operation === operation) return h;
    if (!same(base, h)) throw Error("Inventory conflict");
    const kv = this.kv;
    switch (change.action) {
      case "register": {
        const { id, key } = change;
        if (kv.get(`key/${key}`) || kv.get(`item/${id}`)) throw Error("Duplicate registration");
        kv.put(`key/${key}`, id);
        kv.put(`item/${id}`, { scope: "keep", key, generation: 0, answered_by: "ai-agent" });
        break;
      }
      case "withdraw": {
        const row = kv.get<Survivor>(`item/${change.id}`);
        if (row?.scope !== "keep") throw Error("Lost reply withdrawal");
        kv.put(`item/${change.id}`, { ...row, withdrawn: h.revision + 1 });
        // Without a summary event, a post-restore copy cannot catch up by
        // replay alone. Use the same reconciliation floor as an expired deletion.
        if (!change.summary && this.restoration()) kv.put("expired-through", h.revision + 1);
        break;
      }
      case "ownership": {
        const row = kv.get<Survivor>(`item/${change.id}`);
        if (row?.scope !== "keep" || change.ownership.generation !== row.generation + 1)
          throw Error("Lost ownership");
        kv.put(`item/${change.id}`, { ...row, ...change.ownership });
        break;
      }
      case "erase": {
        const d = change.deletion;
        const row = kv.get<Survivor>(`item/${d.id}`);
        if (!row || (row.scope === "keep" ? row.key !== d.key : !d.owner || !!d.key))
          throw Error("Lost erasure");
        if (d.summary)
          kv.put(`item/${d.id}`, {
            scope: "summary-only",
            ...(row.withdrawn && { withdrawn: row.withdrawn }),
          });
        else kv.delete(`item/${d.id}`);
        if (d.owner) expiring(kv, `owner/${d.id}`, d.n, d.at + 60 * day);
        if (d.key) {
          kv.delete(`key/${d.key}`);
          expiring(kv, `receipt/${d.key}`, d, d.at + 60 * day);
        }
        expiring(kv, `deleted/${serial(h.revision + 1)}`, d, d.at + 60 * day);
        break;
      }
      case "revoke":
        expiring(
          kv,
          `revoked/${change.phone}`,
          { name: change.name, at: change.at, proof: change.proof } satisfies Revocation,
          change.at + 60 * day,
        );
        break;
      default:
        change satisfies never;
    }
    const head = { ...h, revision: h.revision + 1, operation };
    kv.put("head", head);
    return head;
  }
}

export function consistent(answer: ReturnType<Inventory["lookup"]>, head: Head, id: string | null) {
  return !!answer?.head && same(head, answer.head) && answer.id === id && !(id && answer.receipt);
}
