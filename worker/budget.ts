import { current, day, expiring, fingerprint, first, minute, random, serial, type KV } from "./keys.ts";
import type { Availability } from "./rules.ts";

// Integer billionths of a dollar at Go list price, not a cash balance.
// These holds only cover input and output bounded at the confirmed peak tariff.
export const summaryCost = 3_686_400;
const daily = 400_000_000;
const pacific = new Intl.DateTimeFormat("en-CA", {
  timeZone: "America/Los_Angeles",
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
});
// The owner verifies Go coverage and disables balance fallback in Console.
// An earlier cash approval must never authorize use of a shared subscription.
export type Funding = {
  useBalance: false;
  allowance: number;
  credit: number;
  balance: number;
  verifiedUntil: number;
};
export type Subject = { chat?: string; sender: string; localSender: string; identifiedAt: number };
export type Attempt = Subject & {
  id: number;
  chat: string;
  kind: "summary" | "probe";
};
type PendingCost = { chat: string; amount: number; provision: boolean; at: number; windows: string[] };
// Attempt ids increase at reservation. Pad them so the first KV row is the oldest,
// including when the sequence passes from 9 to 10.
const holdKey = (id: number) => `hold/${serial(id)}`;
const amount = (n: number) => Number.isSafeInteger(n) && n >= 0;
function validFunding(f: Funding) {
  return (
    f.useBalance === false &&
    [f.allowance, f.credit, f.balance, f.verifiedUntil].every(amount) &&
    f.balance <= f.credit &&
    f.credit <= f.allowance
  );
}
function periodLimit(period: string, credit: number, start: boolean) {
  if (!period.startsWith("month/")) return daily;
  // Round the finish reserve up without multiplying a large integer credit past safe precision.
  return start ? credit - Math.ceil(credit / 10) : credit;
}
export const localDay = (now: number) => pacific.format(now);
// Pacific midnight can be 23 or 25 hours away. Both offsets are whole hours.
export function pacificMidnight(now: number) {
  const utc = Math.floor(now / day) * day;
  for (const offset of [7, 8, 31, 32]) {
    const edge = utc + (offset * day) / 24;
    if (edge > now && localDay(edge) !== localDay(now)) return edge;
  }
  throw Error("Unknown Pacific date");
}
function pacificTagEnd(now: number, end: number) {
  return localDay(end - day - 1) === localDay(now) && now < end - day / 24 ? end - day / 24 : end;
}
function windows(now: number) {
  const utc = new Date(now).toISOString().slice(0, 10),
    local = localDay(now);
  return [`month/u/${utc.slice(0, 7)}`, `month/p/${local.slice(0, 7)}`, `day/u/${utc}`, `day/p/${local}`];
}

function periodEnd(period: string) {
  const [unit, zone, date] = period.split("/");
  const [year, month, dateOfMonth] = date.split("-").map(Number);
  const end = unit === "month" ? Date.UTC(year, month, 1) : Date.UTC(year, month - 1, dateOfMonth + 1);
  // At UTC midnight Pacific is still on the preceding date, including across DST.
  return zone === "u" ? end : pacificMidnight(end);
}

// A request ends within 20 seconds. Five minutes leaves room for a late receipt
// without holding other senders back long after midnight. Even after deletion,
// a missing receipt costs the full reservation.
export class Ledger {
  kv: KV;
  now: number;
  constructor(kv: KV, now: number) {
    this.kv = kv;
    this.now = now;
  }
  private total(key: string) {
    return this.kv.get<number>(key) ?? 0;
  }
  private adjust(key: string, delta: number) {
    this.kv.put(key, this.total(key) + delta);
  }
  private periodTotal(key: string) {
    return current<number>(this.kv, key, this.now) ?? 0;
  }
  private adjustPeriod(period: string, delta: number, prefix = "") {
    const key = prefix + period;
    expiring(this.kv, key, this.periodTotal(key) + delta, periodEnd(period));
  }
  private senderKeys({ sender, localSender, identifiedAt }: Subject) {
    // The private RPC can cross a day or the extra hour on a long Pacific date.
    if (
      !amount(identifiedAt) ||
      identifiedAt > this.now ||
      Math.floor(identifiedAt / day) !== Math.floor(this.now / day) ||
      this.now >= pacificTagEnd(identifiedAt, pacificMidnight(identifiedAt))
    )
      return;
    const periods = windows(this.now);
    return [`charged/${periods[2]}/${sender}`, `charged/${periods[3]}/${localSender}`];
  }
  // The long Pacific day needs a new address tag for its last hour. Retain
  // the amount under an opaque account id; never renew the old lookup tag.
  async rotateTags() {
    for (const [index, key] of [...this.kv.list<string>({ prefix: "rotate/" })]) {
      if (Number(index.split("/")[1]) > this.now) break;
      const row = this.kv.get<{ value: string; until: number }>(key);
      if (row) {
        const split = key.lastIndexOf("/") + 1;
        const next = key.slice(0, split) + (await fingerprint(key.slice(split)));
        const end = row.until + day / 24;
        if (this.now < end) expiring(this.kv, next, row.value, end);
        this.kv.delete(`expiry/${serial(row.until)}/${key}`);
        this.kv.delete(key);
      }
      this.kv.delete(index);
    }
  }
  private accounts(keys: string[], create = false) {
    return keys.map((key, i) => {
      const found = current<string>(this.kv, key, this.now);
      if (found || !create) return found;
      const end = i === 0 ? (Math.floor(this.now / day) + 1) * day : pacificMidnight(this.now);
      const account = `debit/${random()}`;
      const cut = i === 1 ? pacificTagEnd(this.now, end) : end;
      expiring(this.kv, key, account, cut);
      if (cut < end) this.kv.put(`rotate/${cut}/${account}`, key);
      expiring(this.kv, account, 0, end);
      return account;
    });
  }
  private adjustAccount(key: string, delta: number) {
    const row = this.kv.get<{ value: number; until: number }>(key);
    if (row && row.until > this.now) expiring(this.kv, key, row.value + delta, row.until);
  }
  private overSender(keys: (string | undefined)[], costs: number[]) {
    const pending = first(this.kv.list({ prefix: "rotate/", limit: 1 }));
    if (pending && Number(pending[0].split("/")[1]) <= this.now) return true;
    return keys.some((key, i) => {
      const period = windows(this.now)[i + 2];
      // A tag cannot follow an address across midnight. Until an in-flight
      // charge is reconciled, don't assume it belonged to a different sender.
      const crossing = this.total("submitted") - this.periodTotal(`submitted/${period}`);
      return (
        ((key && current<number>(this.kv, key, this.now)) || 0) +
          costs[i] +
          crossing +
          this.periodTotal(`crossed/${period}`) >
        100_000_000
      );
    });
  }
  nextBoundary() {
    const until = this.kv.get<Funding>("funding")?.verifiedUntil;
    return Math.min(
      (Math.floor(this.now / day) + 1) * day,
      pacificMidnight(this.now),
      until && until > this.now ? until : Infinity,
    );
  }
  private funding() {
    const f = this.kv.get<Funding>("funding");
    if (!f || !validFunding(f) || this.now >= f.verifiedUntil || this.kv.get("stopped")) return;
    return f;
  }
  // Only fresh evidence from the owner's side ends a stop: never time, a probe
  // or a new window.
  stop(why: string) {
    this.kv.put("stopped", why);
  }
  approve(f: Funding) {
    if (!validFunding(f) || f.verifiedUntil <= this.now || f.verifiedUntil > this.now + 31 * day)
      return false;
    this.kv.put("funding", f);
    this.kv.delete("stopped");
    return true;
  }
  // When all windows that refuse a new chat have passed. Undefined: no known day.
  reopens() {
    const f = this.funding();
    const cost = summaryCost + this.total("held");
    if (!f || cost > f.balance) return;
    let until: number | undefined;
    for (const key of windows(this.now)) {
      const limit = periodLimit(key, f.credit, true);
      if (this.periodTotal(key) + cost <= limit) continue;
      if (cost > limit) return;
      until = Math.max(until ?? 0, periodEnd(key));
    }
    return until;
  }
  private capacity(cost: number, start: boolean): Availability {
    const f = this.funding();
    if (!f) return "trouble";
    const held = this.total("held");
    if (cost + held > f.balance) return "limit";
    for (const key of windows(this.now)) {
      if (this.periodTotal(key) + held + cost > periodLimit(key, f.credit, start)) return "limit";
    }
    return "ready";
  }
  status(start: boolean, subject?: Subject): Availability {
    const prepaid = subject?.chat && this.kv.get(`finish/${subject.chat}`);
    const cost = (subject ? !prepaid : start) ? summaryCost : 0;
    const availability = this.capacity(cost, start);
    if (availability !== "ready" || !subject) return availability;
    const keys = this.senderKeys(subject);
    if (
      !keys ||
      (subject.chat && this.total(`cost/${subject.chat}`) + cost > 50_000_000) ||
      this.overSender(this.accounts(keys), [cost, cost])
    )
      return "limit";
    return "ready";
  }
  // Local questions cost nothing. Earmark the final summary once, without creating a
  // submitted request or starting the missing-receipt clock.
  provide(subject: Subject & { chat: string }) {
    return this.book({ ...subject, id: this.next, kind: "intake" });
  }
  reserve(a: Attempt) {
    return this.book(a);
  }
  private book(a: Omit<Attempt, "kind"> & { kind: Attempt["kind"] | "intake" }) {
    // Attempt numbers come from this ledger, not the restorable store. A retry
    // of a submitted number can never authorize a second provider request.
    if (a.id !== this.next || !Number.isSafeInteger(a.id)) return false;
    const reserve = `finish/${a.chat}`;
    const summary = a.kind === "summary";
    const prepaid = !!this.kv.get(reserve);
    const provision = a.kind === "intake";
    const cost = prepaid && a.kind !== "probe" ? 0 : summaryCost;
    const start = a.kind === "probe" || !this.kv.get(`cost/${a.chat}`);
    if (this.capacity(cost, start) !== "ready" || this.total(`cost/${a.chat}`) + cost > 50_000_000)
      return false;
    const periods = windows(this.now);
    const keys = this.senderKeys(a);
    if (!keys) return false;
    // A provision is global, but its sender debit belongs to two independent
    // calendars. At midnight only the changed bucket needs the full hold again.
    if (provision && prepaid) return true;
    const original = this.kv.get<string[]>(`provision/${a.chat}`);
    const existing = this.accounts(keys);
    const costs = existing.map((key, i) =>
      summary && prepaid && (!key || original?.[i] !== key) ? summaryCost : cost,
    );
    if (this.overSender(existing, costs)) return false;
    const accounts = this.accounts(keys, true) as string[];
    accounts.forEach((key, i) => {
      if (summary && original && original[i] !== key) this.adjustAccount(original[i], -summaryCost);
      this.adjustAccount(key, costs[i]);
    });
    this.adjust("held", cost);
    this.adjust(`cost/${a.chat}`, cost);
    if (provision) {
      this.kv.put(reserve, true);
      this.kv.put(`provision/${a.chat}`, accounts);
      return true;
    }
    if (summary) {
      this.kv.delete(reserve);
      this.kv.delete(`provision/${a.chat}`);
    }
    this.adjust("submitted", summaryCost);
    for (const period of periods.slice(2)) this.adjustPeriod(period, summaryCost, "submitted/");
    this.kv.put<PendingCost>(holdKey(a.id), {
      chat: a.chat,
      amount: summaryCost,
      provision: summary && prepaid,
      at: this.now,
      windows: periods,
    });
    this.kv.put(`billing/${a.id}`, accounts);
    this.kv.put("sequence", a.id);
    return true;
  }
  get next() {
    return this.total("sequence") + 1;
  }
  closeUnconfirmed() {
    // Bound a delayed alarm's work. An overdue remainder wakes on the next tick.
    for (let count = 0; ; count++) {
      const oldest = first(this.kv.list<PendingCost>({ prefix: "hold/", limit: 1 }));
      if (!oldest) return Infinity;
      const [key, hold] = oldest;
      const due = hold.at + 5 * minute;
      if (due > this.now || count === 20) return due;
      this.charge(key, hold);
    }
  }
  settle(id: number, confirmed: number | null) {
    const key = holdKey(id);
    const hold = this.kv.get<PendingCost>(key);
    if (!hold || confirmed === null) return false;
    return this.charge(key, hold, confirmed);
  }
  private charge(key: string, hold: PendingCost, receipt?: number) {
    const cost = receipt ?? hold.amount;
    const id = Number(key.slice(5));
    const f = this.kv.get<Funding>("funding");
    if (!f || !amount(cost) || cost > hold.amount || cost > f.balance) {
      this.stop("discrepancy");
      if (receipt !== undefined) return false;
    }
    const excess = hold.amount - cost;
    this.adjust("held", -hold.amount);
    this.adjust("submitted", -hold.amount);
    // Global holds span rollovers. Never resurrect a closed window on a late receipt.
    const active = windows(this.now);
    for (const period of active.slice(2)) {
      if (hold.windows.includes(period)) this.adjustPeriod(period, -hold.amount, "submitted/");
      else if (receipt !== undefined) this.adjustPeriod(period, cost, "crossed/");
    }
    if (excess) {
      if (this.kv.get(`cost/${hold.chat}`)) this.adjust(`cost/${hold.chat}`, -excess);
      for (const account of this.kv.get<string[]>(`billing/${id}`) ?? [])
        this.adjustAccount(account, -excess);
    }
    if (f) this.kv.put("funding", { ...f, balance: Math.max(0, f.balance - cost) });
    for (const period of active) this.adjustPeriod(period, cost);
    this.kv.delete(`billing/${id}`);
    this.kv.delete(key);
    return true;
  }
  // A newer turn can arrive while a reservation is on its way. Keep its existing
  // provision, unless the chat was erased or another turn already replaced it.
  cancel(id: number) {
    const hold = this.kv.get<PendingCost>(holdKey(id));
    const accounts = this.kv.get<string[]>(`billing/${id}`) ?? [];
    if (!hold || !this.settle(id, 0)) return false;
    if (
      hold.provision &&
      this.kv.get(`cost/${hold.chat}`) !== undefined &&
      !this.kv.get(`finish/${hold.chat}`)
    ) {
      this.adjust("held", summaryCost);
      this.adjust(`cost/${hold.chat}`, summaryCost);
      this.kv.put(`finish/${hold.chat}`, true);
      this.kv.put(`provision/${hold.chat}`, accounts);
      for (const account of accounts) this.adjustAccount(account, summaryCost);
    }
    if (!this.total(`cost/${hold.chat}`)) this.kv.delete(`cost/${hold.chat}`);
    return true;
  }
  // A chat that gets no summary must not keep the money for one.
  release(chat: string) {
    if (this.kv.delete(`finish/${chat}`)) {
      this.adjust("held", -summaryCost);
      this.adjust(`cost/${chat}`, -summaryCost);
      for (const account of this.kv.get<string[]>(`provision/${chat}`) ?? [])
        this.adjustAccount(account, -summaryCost);
    }
    this.kv.delete(`provision/${chat}`);
  }
  forget(chat: string) {
    this.release(chat);
    this.kv.delete(`cost/${chat}`);
  }
}
