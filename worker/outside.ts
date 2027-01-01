import type { Env } from "./store.ts";
import { DurableObject } from "cloudflare:workers";
import { type Attempt, Ledger, type Subject } from "./budget.ts";
import { Inventory, type Head, type Pending, type Restoration } from "./inventory.ts";
import { alarmTime, current, expire, random } from "./keys.ts";
import { challenge, holds, open } from "./pairing.ts";

type CopyKey = { key: string; since: number };

// No public fetch handler: these capabilities exist only on the private binding.
export class Outside extends DurableObject<Env> {
  private get inventory() {
    return new Inventory(this.ctx.storage.kv);
  }
  private get ledger() {
    return new Ledger(this.ctx.storage.kv, Date.now());
  }
  start(bootstrap: boolean) {
    return this.inventory.start(bootstrap ? random() : undefined);
  }
  rotate(restoration: Restoration) {
    return this.inventory.rotate(restoration);
  }
  restoration() {
    return this.inventory.restoration();
  }
  async restored(outcome: Restoration["outcome"], paired: string[]) {
    this.inventory.restored(outcome, paired);
    await this.alarm();
  }
  async challenge() {
    const token = challenge(this.ctx.storage.kv, Date.now());
    await this.alarm();
    return token;
  }
  open(token: string, signature: string) {
    return open(this.ctx.storage.kv, Date.now(), this.env.OWNER_KEY!, token, signature);
  }
  holds(pass: string) {
    return holds(this.ctx.storage.kv, Date.now(), this.env.OWNER_KEY!, pass);
  }
  unpaired() {
    return this.inventory.unpaired(Date.now());
  }
  // The key grants nothing by itself. The copy job brings its own read-only calls.
  copies() {
    const kv = this.ctx.storage.kv;
    return { key: kv.get<CopyKey>("copy-key"), last: kv.get<{ at: number; count: number }>("copied") };
  }
  allowCopies(key: string) {
    const kv = this.ctx.storage.kv;
    if (kv.get<CopyKey>("copy-key")?.key !== key) kv.put<CopyKey>("copy-key", { key, since: Date.now() });
    return this.copies();
  }
  lookup(key: string) {
    return this.inventory.lookup(key, Date.now());
  }
  ownerReceipt(id: string) {
    return this.inventory.ownerReceipt(id, Date.now());
  }
  removals(after: Head) {
    return this.inventory.removals(after, Date.now());
  }
  decisions(ids: string[]) {
    return this.inventory.decisions(ids);
  }
  emptied(phone: string, proof: string) {
    return this.inventory.emptied(phone, proof, Date.now());
  }
  revoked(phone: string) {
    return current<unknown>(this.ctx.storage.kv, `revoked/${phone}`, Date.now()) !== undefined;
  }
  async apply(request: Pending) {
    const head = this.ctx.storage.transactionSync(() => {
      const change = request.change;
      const result = this.inventory.apply(request);
      if (change.action === "erase") this.ledger.forget(change.deletion.id);
      return result;
    });
    await this.alarm();
    return head;
  }
  admission() {
    const ledger = this.ledger;
    return { availability: ledger.status(true), edge: ledger.nextBoundary() };
  }
  status(start: boolean, subject?: Subject) {
    return this.ledger.status(start, subject);
  }
  nextAttempt() {
    return this.ledger.next;
  }
  async reserve(attempt: Attempt) {
    const before = this.ledger.status(true);
    const ok = this.ctx.storage.transactionSync(() => this.ledger.reserve(attempt));
    if (ok) await this.alarm();
    if (before !== this.ledger.status(true))
      this.ctx.waitUntil(this.env.CHAT.getByName("chat").admissionChanged());
    return ok;
  }
  async settle(id: number, confirmed: number | null) {
    const before = this.ledger.status(true);
    const ok = this.ctx.storage.transactionSync(() => this.ledger.settle(id, confirmed));
    if (ok) await this.alarm();
    if (before !== this.ledger.status(true))
      this.ctx.waitUntil(this.env.CHAT.getByName("chat").admissionChanged());
    return ok;
  }
  async alarm() {
    const ledger = this.ledger;
    await ledger.rotateTags();
    const next = expire(this.ctx.storage.kv, ledger.now);
    if (next !== undefined) await this.ctx.storage.setAlarm(alarmTime(next, ledger.now));
  }
}
