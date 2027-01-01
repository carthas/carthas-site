import type { Env } from "./store.ts";
import type { Availability } from "./rules.ts";
import { DurableObject } from "cloudflare:workers";
import { type Attempt, type Funding, Ledger, type Subject } from "./budget.ts";
import { Inventory, type Head, type Pending, type Restoration } from "./inventory.ts";
import { missedCopy, type CopyStatus } from "./copy.ts";
import { ownerMail } from "./owner.ts";
import { alarmTime, current, day, expire, minute, random } from "./keys.ts";
import { challenge, holds, open } from "./pairing.ts";

type CopyKey = { key: string; since: number; grant: string };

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
  private get copyKey() {
    return this.ctx.storage.kv.get<CopyKey>("copy-key");
  }
  copies() {
    const allowed = this.copyKey;
    const key = allowed && { key: allowed.key, since: allowed.since };
    return { key, last: this.ctx.storage.kv.get<CopyStatus>("copied") };
  }
  async allowCopies(key: string) {
    const { key: allowed } = this.copies();
    if (allowed?.key !== key) {
      const kv = this.ctx.storage.kv;
      const since = Date.now();
      kv.put<CopyKey>("copy-key", { key, since, grant: random() });
      // Unlike history or a key grant, this identity outlives restores and key changes.
      if (!allowed) kv.put("copy-source", random());
      // A replacement must not postpone an existing deadline or inherit a spent one.
      if (kv.get("copy-due") === undefined) kv.put("copy-due", since + 20 * day);
      await this.alarm();
    }
    return this.copies();
  }
  async openCopy(token: string, signature: string) {
    const allowed = this.copyKey;
    if (!allowed) return;
    return open(this.ctx.storage.kv, Date.now(), allowed.key, token, signature, "copy", allowed.grant);
  }
  async copySource(pass: string) {
    const kv = this.ctx.storage.kv;
    const allowed = this.copyKey;
    if (
      allowed &&
      (await holds(kv, Date.now(), allowed.grant, pass, "copy")) &&
      allowed.grant === this.copyKey?.grant
    )
      return kv.get<string>("copy-source");
  }
  async copied(pass: string, history: string, revision: number, count: number) {
    const source = await this.copySource(pass);
    const head = this.inventory.head();
    if (!source || head.history !== history || head.revision !== revision) return false;
    const at = Date.now();
    this.ctx.storage.kv.put<CopyStatus>("copied", { at, count });
    this.ctx.storage.kv.put("copy-due", at + 20 * day);
    await this.alarm();
    return true;
  }
  private async warnIfLate(now: number) {
    const kv = this.ctx.storage.kv;
    const due = kv.get<number>("copy-due");
    if (due === undefined || due > now) return;
    // Reserve the retry before waiting for mail: other alarm work can run in parallel.
    const retry = now + 60 * minute;
    kv.put("copy-due", retry);
    try {
      const mail = ownerMail(this.env);
      if (!mail) return;
      await mail.send(missedCopy(this.copies().last));
      if (kv.get("copy-due") === retry) kv.delete("copy-due");
    } catch {
      // Keep the deadline. Mail errors can include addresses; never log them.
      return;
    }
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
    return {
      availability: ledger.status(true),
      edge: ledger.nextBoundary(),
      reopens: ledger.reopens(),
    };
  }
  status(start: boolean, subject?: Subject) {
    return this.ledger.status(start, subject);
  }
  nextAttempt() {
    return this.ledger.next;
  }
  private async change<T>(apply: (ledger: Ledger) => T) {
    const before = this.ledger.status(true);
    const result = this.ctx.storage.transactionSync(() => apply(this.ledger));
    if (result !== false) await this.sweep();
    this.notifyIfChanged(before);
    return result;
  }
  private notifyIfChanged(before: Availability) {
    if (before !== this.ledger.status(true))
      this.ctx.waitUntil(this.env.CHAT.getByName("chat").admissionChanged());
  }
  provide(subject: Subject & { chat: string }) {
    return this.change((ledger) => ledger.provide(subject));
  }
  reserve(attempt: Attempt) {
    return this.change((ledger) => ledger.reserve(attempt));
  }
  settle(id: number, confirmed: number | null) {
    return this.change((ledger) => ledger.settle(id, confirmed));
  }
  cancel(id: number) {
    return this.change((ledger) => ledger.cancel(id));
  }
  stop(why: string) {
    return this.change((ledger) => ledger.stop(why));
  }
  release(chat: string) {
    return this.change((ledger) => ledger.release(chat));
  }
  endProbe(chat: string) {
    return this.change((ledger) => ledger.forget(chat));
  }
  // Private like the operations above: the owner command authenticates first.
  approve(funding: Funding) {
    return this.change((ledger) => ledger.approve(funding));
  }
  protected get alarmNow() {
    return Date.now();
  }
  async alarm() {
    const before = this.ledger.status(true);
    await this.sweep();
    this.notifyIfChanged(before);
  }
  private async sweep() {
    const ledger = new Ledger(this.ctx.storage.kv, this.alarmNow);
    await ledger.rotateTags();
    await this.warnIfLate(ledger.now);
    const kv = this.ctx.storage.kv;
    const next = this.ctx.storage.transactionSync(() =>
      Math.min(
        ledger.closeUnconfirmed(),
        expire(kv, ledger.now) ?? Infinity,
        kv.get<number>("copy-due") ?? Infinity,
      ),
    );
    if (next < Infinity) await this.ctx.storage.setAlarm(alarmTime(next, ledger.now));
  }
}
