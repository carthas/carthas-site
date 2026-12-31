import type { Env } from "./store.ts";
import { DurableObject } from "cloudflare:workers";
import { type Attempt, Ledger, type Subject } from "./budget.ts";
import { Inventory, type Head, type Pending } from "./inventory.ts";
import { alarmTime, current, expire, random } from "./keys.ts";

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
  rotate() {
    return this.inventory.rotate(random());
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
