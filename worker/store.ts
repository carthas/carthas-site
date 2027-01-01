import { DurableObject } from "cloudflare:workers";
import {
  decode,
  type Frame,
  type HelloFrame,
  type HelloPhoneFrame,
  type Event,
  type VisitorEvent,
  type Summary,
} from "../chat/generated/message_format.ts";
import { readCopy, type CopyRequest } from "./copy.ts";
import type { MailBindings } from "./owner.ts";
import { computer } from "./computer.ts";
import { alarmTime, current, day, expire, expiring, fingerprint, minute, random } from "./keys.ts";
import { consistent, type Deletion } from "./inventory.ts";
import { identify, issueTicket, traffic, type Ticket } from "./sender.ts";
import { Outside } from "./outside.ts";
import {
  challenge,
  issue,
  pair,
  site,
  validProof,
  type Link,
  type Phone,
  type PairRequest,
} from "./pairing.ts";
import { leave, recover } from "./recovery.ts";
import {
  active,
  denied,
  done,
  dueKey,
  eligible,
  Store,
  type Availability,
  type Due,
  type Job,
  type Posted,
  type RecordState,
} from "./rules.ts";
import { answer, patience, probe, probeBudget, summarize } from "./agent/intake.ts";
import { approved } from "./agent/provider.ts";
import { compose, type Closed, type OwnerMail } from "./mail.ts";
import { page, type SearchState } from "./search.ts";
export { Outside };

export interface Env extends MailBindings {
  CHAT: DurableObjectNamespace<Chat>;
  OUTSIDE: DurableObjectNamespace<Outside>;
  SENDER_SECRET?: string;
  // The public half from the owner's Mac. Not a secret, and not kept in the repository.
  OWNER_KEY?: string;
  AGENT_KEY?: string;
  OWNER_MAIL?: OwnerMail;
}
// Three failed answers in a row close the chat until a made-up question works.
// Unusable answers count once for each sender, under unusable/, so that one
// visitor cannot close it for everyone. Here are those of a silent service.
type Health = { failures: number; down?: { probe: number } };
type Tags = NonNullable<Awaited<ReturnType<typeof identify>>>;
const payer = (chat: string, tags?: Tags) => {
  if (!tags) return;
  const { sender, localSender, identifiedAt } = tags;
  return { chat, subject: { sender, localSender, identifiedAt } };
};
type Answering = { turn: number; until: number };
const second = minute / 60;
const probeEvery = 5 * minute;
const summaryHour = 60 * minute;
const summaryTries = 3;
const summaryLimit = 20_000;

type Guest = { kind: "guest"; ticket: Ticket; until: number };
type Visitor = { kind: "visitor"; ticket?: Ticket; key: string; replay?: number };
type Handshake = { kind: "challenge"; random: string; until: number };
type Paired = { kind: "paired"; phone: string; history: string; cursor?: SearchState; replay?: number };
type Session = Guest | Visitor | Handshake | Paired;
const attachment = (ws: WebSocket): Session => ws.deserializeAttachment();
const headers = { "Cache-Control": "no-store" };
const response = (body: unknown, status = 200) => Response.json(body, { status, headers });
const offline = (forget = false): Frame => ({ kind: "offline", forget });
const send = (ws: WebSocket, frame: Frame) => {
  if (ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify(frame));
};
function close(ws: WebSocket) {
  if (ws.readyState === WebSocket.OPEN) ws.close(1000);
}

function diagnose(operation: "store" | "search" | "agent" | "mail") {
  console.error(JSON.stringify({ operation, id: random(), at: Date.now() }));
}

export async function route(req: Request, env: Env): Promise<Response> {
  const url = new URL(req.url);
  const path = url.pathname;
  const posts = ["/api/pair", "/api/emptied", "/api/computer"];
  if (url.search || ![...posts, "/api/chat", "/api/phone", "/api/health"].includes(path))
    return response(null, 404);
  if (
    (path === "/api/chat" && req.headers.get("Origin") !== site) ||
    (path !== "/api/chat" && req.headers.has("Origin") && req.headers.get("Origin") !== site)
  )
    return response(null, 403);
  const socket = path === "/api/chat" || path === "/api/phone";
  if (
    req.method !== (posts.includes(path) ? "POST" : "GET") ||
    socket !== (req.headers.get("Upgrade")?.toLowerCase() === "websocket")
  )
    return response(null, 400);
  if (!env.SENDER_SECRET) return path === "/api/health" ? response({ open: false }) : response(null, 503);
  try {
    if (path === "/api/emptied") {
      if (Number(req.headers.get("content-length") ?? Infinity) > 1024) return response(null, 400);
      const body = await req.json<{ phone: string; receipt: string }>().catch(() => null);
      if (!body || typeof body.phone !== "string" || typeof body.receipt !== "string")
        return response(null, 400);
      const ok = await env.OUTSIDE.getByName("outside").emptied(body.phone, await fingerprint(body.receipt));
      return ok ? response({ done: true }) : response(null, 403);
    }
    if (path === "/api/computer") {
      if (!env.OWNER_KEY) return response(null, 503);
      // A reconciliation page carries up to 100 conversation ids.
      const length = Number(req.headers.get("content-length") ?? Infinity);
      if (!Number.isSafeInteger(length) || length > 8192) return response(null, 400);
      const body = await req.json<Record<string, unknown>>().catch(() => null);
      if (length > 1024 && body?.call !== "copy-decisions") return response(null, 400);
      const answer = body && typeof body === "object" ? await computer(body, env) : undefined;
      return answer ? response(answer) : response(null, answer === null ? 403 : 400);
    }
    const forwarded = new Request(req);
    forwarded.headers.delete("x-sender");
    if (path === "/api/chat" || path === "/api/pair") {
      const address = req.headers.get("CF-Connecting-IP");
      if (!address) return response(null, 503);
      forwarded.headers.set(
        "x-sender",
        JSON.stringify(await issueTicket(address, env.SENDER_SECRET, Date.now())),
      );
    }
    return await env.CHAT.getByName("chat").fetch(forwarded);
  } catch {
    diagnose("store");
    return response(null, 503);
  }
}
export default { fetch: route };

export class Chat extends DurableObject<Env> {
  private get outside() {
    return this.env.OUTSIDE.getByName("outside");
  }
  private get kv() {
    return this.ctx.storage.kv;
  }
  private get sockets() {
    return this.ctx.getWebSockets();
  }
  private store() {
    const store = new Store(this.kv, Date.now(), random());
    store.mailing = !!this.env.OWNER_MAIL;
    return store;
  }
  // Work of this instance only. What must outlast it is under due/ and answering/.
  private running = new Map<string, string>();
  private summing = new Set<string>();
  private busy = new Set<"probe" | "mail">();
  private get health() {
    return this.kv.get<Health>("health") ?? { failures: 0 };
  }
  private available(funds: Availability): Availability {
    return !this.env.AGENT_KEY || this.health.down ? "trouble" : funds;
  }
  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    ctx.blockConcurrencyWhile(async () => {
      const previous = this.kv.get<{ history: string }>("head");
      const recovered = await recover(ctx.storage, this.outside, Date.now());
      if (previous && previous.history !== this.store().head.history) {
        this.restartSockets();
      } else if (recovered) {
        await ctx.storage.sync();
        this.broadcast(recovered.store);
        if (recovered.change.action === "erase") this.notify(recovered.change.deletion);
        if (recovered.change.action === "revoke") this.disconnect(recovered.change.phone);
      }
      await this.schedule();
    });
  }
  protected restartSockets() {
    // A normal close would end the just-restored pending turn.
    for (const ws of this.sockets) if (ws.readyState === WebSocket.OPEN) ws.close(1012);
  }
  private get unsent() {
    return [...this.kv.list({ prefix: "outbox/", limit: 1 })].length > 0;
  }
  protected async schedule() {
    const now = Date.now();
    let alarm = expire(this.kv, now) ?? Infinity;
    // Work on its way needs an alarm too, because only an alarm wakes a
    // restarted object. Past its time it rings once a minute: each ring
    // writes storage and asks the ledger, and the free plan limits requests.
    const wake = (at: number, started: boolean) =>
      (alarm = Math.min(alarm, started && at <= now ? now + minute : at));
    for (const [key, { at }] of this.kv.list<Due>({ prefix: "due/" }))
      wake(at, this.summing.has(key.slice(4)));
    for (const [key, { until }] of this.kv.list<Answering>({ prefix: "answering/" }))
      wake(until, this.running.has(key.slice(10)));
    const { down } = this.health;
    if (down && this.env.AGENT_KEY) wake(down.probe, this.busy.has("probe"));
    if (this.env.OWNER_MAIL) {
      if (this.unsent) wake(this.kv.get<number>("mail-retry") ?? now, this.busy.has("mail"));
      alarm = Math.min(alarm, this.kv.get<number>("admission-check") ?? Infinity);
    }
    for (const [, at] of this.kv.list<number>({ prefix: "live/" })) alarm = Math.min(alarm, at);
    for (const ws of this.sockets) {
      const a = attachment(ws);
      if (ws.readyState !== WebSocket.OPEN) continue;
      if ("until" in a) alarm = Math.min(alarm, a.until);
      if (a.kind === "visitor" && a.ticket) alarm = Math.min(alarm, a.ticket.expires);
      if ("replay" in a && a.replay !== undefined) alarm = now;
      if (a.kind === "paired") alarm = Math.min(alarm, this.kv.get<number>("admission-check") ?? now);
    }
    alarm = alarmTime(alarm, now);
    const scheduled = await this.ctx.storage.getAlarm();
    if (alarm < Infinity && (scheduled === null || scheduled > alarm)) await this.ctx.storage.setAlarm(alarm);
  }
  private async transact<T>(store: Store, change: () => T): Promise<T> {
    const result = this.ctx.storage.transactionSync(change);
    const pending = store.pending;
    if (pending) {
      const head = await this.outside.apply(pending);
      this.ctx.storage.transactionSync(() => store.finish(head));
    }
    await this.ctx.storage.sync();
    this.broadcast(store);
    if (pending?.change.action === "erase") this.notify(pending.change.deletion);
    await this.publishStatus();
    this.work();
    await this.schedule();
    return result;
  }
  private broadcast(store: Store) {
    for (const e of store.emitted) {
      const s = store.state(e.conversation);
      for (const ws of this.sockets) {
        const a = attachment(ws);
        if (a.kind !== "paired" || a.replay !== undefined || !store.phone(a.phone)) continue;
        send(ws, { kind: "events", events: [e], more: false });
        if (s && e.waiting !== undefined) {
          const { id, answered_by, generation, waiting } = s.chat;
          send(ws, { kind: "answering", conversation: id, answered_by, generation, waiting });
        }
      }
    }
    const id = store.emitted[0]?.conversation;
    if (!id || !store.visible.length) return;
    const key = store.state(id)?.key;
    for (const ws of this.sockets) {
      const a = attachment(ws);
      if (a.kind === "visitor" && a.replay === undefined && a.key === key)
        send(ws, { kind: "visitor-events", items: store.visible, more: false });
    }
  }
  private notify(d: Deletion) {
    for (const ws of this.sockets) {
      const a = attachment(ws);
      if (a.kind !== "visitor" || a.key !== d.key) continue;
      send(ws, d.owner ? offline(true) : done(d.call));
      close(ws);
    }
  }
  private tell(frame: Frame, to: (key: string) => boolean) {
    for (const ws of this.sockets) {
      const a = attachment(ws);
      if (a.kind === "visitor" && to(a.key)) send(ws, frame);
    }
  }
  private locked<T>(change: (store: Store) => Promise<T>) {
    return this.ctx.blockConcurrencyWhile(() => change(this.store()));
  }
  private background(operation: "agent" | "mail", work: Promise<unknown>) {
    this.ctx.waitUntil(work.catch(() => diagnose(operation)));
  }

  // The AI agent's part. A request runs outside the barrier, so Join, Delete
  // and other chats never wait for it. Only a job that is still current may
  // commit; a late result just settles its cost.
  protected async begin(id: string, from: number) {
    const store = this.store();
    const state = store.state(id);
    if (!this.env.AGENT_KEY || !state || !eligible(state, store.head.history, store.now)) return;
    const until = from + patience;
    this.kv.put<Answering>(`answering/${id}`, { turn: state.turn, until: until + second });
    const known = this.running.get(id);
    const message = known ?? random();
    this.tell({ kind: "writing", id: message }, (key) => key === state.key);
    if (known) return;
    this.running.set(id, message);
    this.background("agent", this.converse(id, message));
    await this.schedule();
  }
  private async converse(id: string, message: string) {
    try {
      // One request at a time for each chat: a newer turn waits for the older
      // one to settle, then gets what is left of its own time.
      for (;;) {
        const store = this.store();
        const state = store.state(id);
        const job = state && eligible(state, store.head.history, store.now);
        const row = this.kv.get<Answering>(`answering/${id}`);
        if (!state || !job || !row || this.health.down) {
          this.kv.delete(`answering/${id}`);
          return;
        }
        const current = () => {
          const now = this.store();
          const s = now.state(id);
          const expected = s && eligible(s, now.head.history, now.now);
          return !!expected && expected.turn === job.turn && expected.generation === job.generation;
        };
        await this.confirmCatalog();
        let tags: Tags | undefined;
        const outcome = await answer(
          this.outside,
          this.env.AGENT_KEY!,
          async () => payer(id, (tags = await this.tags(id))),
          store.lines(id),
          state.agent ?? {},
          row.until - second,
          () => !this.health.down && current(),
        );
        const again = await this.locked(async (after) => {
          if (outcome.kind === "done") this.healthy();
          if (outcome.kind === "failed") await this.failed(outcome.delivered ? tags : undefined);
          if (outcome.kind === "check") await this.pause();
          if (outcome.kind === "done") {
            const { text, ...turn } = outcome.value;
            if (await this.transact(after, () => after.answer(job, message, text, turn))) {
              this.settled(id);
              return false;
            }
          }
          if (!current()) return true;
          this.settled(id);
          if (this.health.down) return false;
          this.tell(offline(), (key) => key === state.key);
          await this.publishStatus();
          await this.schedule();
          return false;
        });
        if (!again) return;
      }
    } finally {
      // Still there only when something broke off the work. Its row then needs
      // an alarm, so that the page hears that no answer comes.
      if (this.running.get(id) === message) {
        this.running.delete(id);
        await this.locked(() => this.schedule());
      }
    }
  }
  // Inside the barrier, so the next Send starts new work instead of joining
  // work that has already ended.
  private settled(id: string) {
    this.running.delete(id);
    this.kv.delete(`answering/${id}`);
  }
  private async tags(id: string) {
    const ticket = current<Ticket>(this.kv, `turn/${id}`, Date.now());
    return ticket && (await identify(ticket, this.env.SENDER_SECRET!, Date.now()));
  }
  // The approved price and model are read again once a day, before the first
  // paid request of any kind. An unreadable list proves no change, so it is read again after
  // ten minutes; the approval itself still expires.
  private async confirmCatalog() {
    const last = this.kv.get<number>("catalog") ?? 0;
    if (Date.now() - last < day) return;
    const same = await approved(2000);
    if (same !== false) this.kv.put("catalog", Date.now() - (same ? 0 : day - 10 * minute));
    if (same === false) await this.outside.stop("discrepancy");
  }
  private healthy() {
    if (this.health.down) return;
    this.reopen();
  }
  private reopen() {
    this.kv.delete("health");
    for (const [key] of [...this.kv.list({ prefix: "unusable/" })]) this.kv.delete(key);
  }
  private async failed(tags?: Tags) {
    const { failures, down } = this.health;
    if (down) return;
    const now = Date.now();
    if (tags) {
      const { times, key, hash } = await traffic(this.kv, now, tags, random(), "unusable");
      if (!times.length) expiring(this.kv, key, { at: now, hash }, now + day);
    }
    const silent = failures + Number(!tags);
    if (silent + [...this.kv.list({ prefix: "unusable/" })].length < 3)
      this.kv.put<Health>("health", { failures: silent });
    else await this.pause();
  }
  private async pause() {
    if (this.health.down) return;
    this.kv.put<Health>("health", { failures: 3, down: { probe: Date.now() + probeEvery } });
    const store = this.store();
    this.tell(offline(), (key) => store.byKey(key)?.chat.answered_by !== "answerer");
    await this.publishStatus();
    await this.schedule();
  }
  private async recoverHealth() {
    try {
      await this.confirmCatalog();
      const id = probeBudget(Date.now());
      const outcome = await probe(this.outside, this.env.AGENT_KEY!, id);
      if (outcome.kind !== "done") return;
      await this.outside.endProbe(id);
      await this.locked(async () => {
        this.reopen();
        await this.publishStatus();
      });
    } finally {
      this.busy.delete("probe");
      await this.locked(() => this.schedule());
    }
  }
  private async summary(id: string) {
    try {
      await this.confirmCatalog();
      const who = payer(id, await this.tags(id));
      const store = this.store();
      const state = store.state(id);
      const due = this.kv.get<Due>(dueKey(id));
      if (!state?.key || !due) return;
      const job = {
        id,
        history: store.head.history,
        generation: state.chat.generation,
        turn: state.turn,
      };
      const current = () => {
        const now = this.store();
        const s = now.state(id);
        return (
          !!s?.key &&
          s.turn === job.turn &&
          s.chat.generation === job.generation &&
          now.head.history === job.history
        );
      };
      // A restart during the last try leaves its row here with no try left.
      const over = due.tries >= summaryTries || store.now - due.since >= summaryHour;
      const postponed = !!this.health.down && !over;
      const tries = postponed || over ? due.tries : due.tries + 1;
      // Written before the request, so a restart cannot win another try.
      this.kv.put<Due>(dueKey(id), { ...due, tries, at: store.now + (tries < 2 ? minute : 10 * minute) });
      if (postponed) return;
      const outcome =
        who && this.env.AGENT_KEY && !over
          ? await summarize(
              this.outside,
              this.env.AGENT_KEY,
              who,
              store.lines(id),
              state.agent ?? {},
              state.chat.summary,
              summaryLimit,
              () => !this.health.down && current(),
            )
          : ({ kind: "unfunded" } as const);
      if (outcome.kind === "check") await this.locked(() => this.pause());
      if (
        outcome.kind === "stale" ||
        ((outcome.kind === "failed" || outcome.kind === "check") && tries < summaryTries)
      )
        return;
      await this.locked(async (after) => {
        if (outcome.kind === "done") {
          await this.transact(after, () => after.summary(job, outcome.value));
          return;
        }
        if (await this.transact(after, () => after.missing(job))) await this.outside.release(id);
      });
    } finally {
      this.summing.delete(id);
      await this.locked(() => this.schedule());
    }
  }
  private async deliver() {
    try {
      // A restart during sending tries again at this time.
      this.kv.put("mail-retry", Date.now() + probeEvery);
      for (const [key, row] of [...this.kv.list<Posted>({ prefix: "outbox/" })]) {
        const mail = compose(
          row,
          "chat" in row ? this.kv.get<RecordState>(`chat/${row.chat}`)?.chat : undefined,
        );
        if (mail) await this.env.OWNER_MAIL!.send(mail);
        // A newer row that took this place during sending stays for the next round.
        if (this.kv.get<Posted>(key)?.stamp === row.stamp) this.kv.delete(key);
      }
      this.kv.delete("mail-retry");
    } finally {
      this.busy.delete("mail");
      await this.locked(async () => {
        // A row posted while a mail was on its way is due at once.
        await this.schedule();
      });
    }
  }
  // Start whatever is due. Each kind of work guards itself against a second start.
  private work() {
    const now = Date.now();
    for (const [key, row] of this.kv.list<Due>({ prefix: "due/" })) {
      const id = key.slice(4);
      if (row.at > now || this.summing.has(id)) continue;
      this.summing.add(id);
      this.background("agent", this.summary(id));
    }
    const { down } = this.health;
    if (down && down.probe <= now && this.env.AGENT_KEY && !this.busy.has("probe")) {
      this.busy.add("probe");
      this.kv.put<Health>("health", { failures: 3, down: { probe: now + probeEvery } });
      this.background("agent", this.recoverHealth());
    }
    if (
      this.env.OWNER_MAIL &&
      !this.busy.has("mail") &&
      (this.kv.get<number>("mail-retry") ?? 0) <= now &&
      this.unsent
    ) {
      this.busy.add("mail");
      this.background("mail", this.deliver());
    }
  }
  // A restart can lose an in-flight request. Offer the form rather than pay
  // twice: the outside ledger charges in full if no receipt arrives.
  private abandon(now: number) {
    for (const [key, row] of [...this.kv.list<Answering>({ prefix: "answering/" })]) {
      const id = key.slice(10);
      if (row.until > now || this.running.has(id)) continue;
      this.kv.delete(key);
      const store = this.store();
      const state = store.state(id);
      if (state && eligible(state, store.head.history, now)?.turn === row.turn)
        this.tell(offline(), (key) => key === state.key);
    }
  }
  async alarm() {
    return this.ctx.blockConcurrencyWhile(async () => {
      const store = this.store();
      this.abandon(store.now);
      let continued = false;
      for (const ws of this.sockets) {
        const a = attachment(ws);
        if (ws.readyState !== WebSocket.OPEN) continue;
        if ("until" in a && store.now >= a.until) close(ws);
        if (a.kind === "visitor" && a.ticket && store.now >= a.ticket.expires) {
          delete a.ticket;
          ws.serializeAttachment(a);
        }
        if (!continued && "replay" in a && a.replay !== undefined) {
          continued = true;
          this.replay(ws, store, a.replay);
        }
      }
      await this.transact(store, () => store.idle());
    });
  }
  async fetch(req: Request) {
    const path = new URL(req.url).pathname;
    const raw = req.headers.get("x-sender");
    const ticket: Ticket | undefined = raw ? JSON.parse(raw) : undefined;
    if (path === "/api/pair") {
      const length = Number(req.headers.get("content-length") ?? Infinity);
      if (!ticket || !req.body || !Number.isSafeInteger(length) || length < 1 || length > 8192)
        return response(null, 400);
      const request = await req.json<PairRequest | { challenge: true }>().catch(() => null);
      if (!request || typeof request !== "object") return response(null, 400);
      return this.ctx.blockConcurrencyWhile(async () => {
        const now = Date.now();
        const tags = await identify(ticket, this.env.SENDER_SECRET!, now);
        if (!tags) return response(null, 400);
        const result =
          request.challenge === true
            ? { challenge: challenge(this.kv, now) }
            : await pair(this.kv, now, tags.pairing, request);
        await this.schedule();
        return response(result);
      });
    }
    return this.ctx.blockConcurrencyWhile(async () => {
      if (path === "/api/health") return response({ open: (await this.siteStatus()).open });
      const [client, ws] = Object.values(new WebSocketPair());
      const until = Date.now() + 10_000;
      const a: Session =
        path === "/api/phone"
          ? { kind: "challenge", random: random(), until }
          : { kind: "guest", ticket: ticket!, until };
      this.ctx.acceptWebSocket(ws);
      ws.serializeAttachment(a);
      if (a.kind === "challenge") send(ws, { kind: "challenge", v: 1, random: a.random });
      await this.schedule();
      return new Response(null, { status: 101, webSocket: client, headers });
    });
  }
  private async siteStatus() {
    return this.store().site(this.available(await this.outside.status(true)));
  }
  private async publishStatus(newPeer?: WebSocket) {
    const peers = this.sockets.filter((ws) => {
      const a = attachment(ws);
      return ws.readyState === WebSocket.OPEN && a.kind === "paired" && this.kv.get(`phone/${a.phone}`);
    });
    if (!peers.length && !this.env.OWNER_MAIL) return;
    const { availability, edge, reopens } = await this.outside.admission();
    const store = this.store();
    const status = store.site(this.available(availability));
    const encoded = JSON.stringify(status);
    if (this.kv.get("site-status") !== encoded) {
      this.kv.put("site-status", encoded);
      for (const peer of peers) send(peer, status);
    } else if (newPeer) send(newPeer, status);
    const starts = store.starts();
    const full = starts.length >= 60;
    this.report(
      store,
      // A stop waits for the owner, also when it came during an outage.
      availability === "trouble" || !this.env.AGENT_KEY
        ? "stopped"
        : this.health.down
          ? "trouble"
          : availability === "limit"
            ? reopens === undefined
              ? "stopped"
              : "spending"
            : full
              ? "count"
              : undefined,
      reopens,
    );
    const next = Math.min(edge, full ? starts[0] + day : Infinity);
    if (next !== this.kv.get("admission-check")) this.kv.put("admission-check", next);
  }
  // One mail for each change. The caller sets the alarm that sends it. A chat that never opened has nothing to report.
  private report(store: Store, cause: Closed | undefined, until?: number) {
    const before = this.kv.get<Closed | "open">("reported");
    const now = cause ?? "open";
    if (!store.mailing || now === before || (!before && cause)) return;
    this.kv.put("reported", now);
    if (!before) return;
    store.post(cause ? { kind: "offline", cause, until } : { kind: "back" });
  }
  private async admission(store: Store, state: RecordState | undefined, ticket?: Ticket) {
    const tags = ticket && (await identify(ticket, this.env.SENDER_SECRET!, store.now));
    if (!tags) return;
    const start = !active(state, store.now);
    const availability = await this.outside.status(start, {
      chat: state?.chat.id,
      identifiedAt: tags.identifiedAt,
      sender: tags.sender,
      localSender: tags.localSender,
    });
    const counts = start ? await traffic(this.kv, store.now, tags, store.operation) : undefined;
    return { counts, availability: this.available(availability) };
  }
  private async lookup(store: Store, key: string) {
    const answer = await this.outside.lookup(key).catch(() => {
      diagnose("store");
      return undefined;
    });
    if (!answer) return;
    const state = store.byKey(key);
    if (!consistent(answer, store.head, state?.chat.id ?? null) || (state && state.key !== key)) return;
    return { state, receipt: answer.receipt };
  }
  // A single alarm invocation advances one page. While it is catching up,
  // live changes join the same durable stream rather than overtaking the page.
  private replay(ws: WebSocket, store: Store, after: number) {
    const a = attachment(ws);
    if (a.kind !== "paired" && a.kind !== "visitor") return close(ws);
    const id = a.kind === "visitor" ? store.byKey(a.key)?.chat.id : undefined;
    if (
      a.kind === "visitor" ? !id : !store.phone(a.phone) || after < (this.kv.get<number>("replay-floor") ?? 0)
    )
      return close(ws);
    const rows = store.replay(after, id);
    const more = rows.length > 100;
    const entries = rows.slice(0, 100);
    if (id) send(ws, { kind: "visitor-events", items: entries as VisitorEvent[], more });
    else send(ws, { kind: "events", events: entries as Event[], more });
    ws.serializeAttachment({ ...a, replay: more ? entries.at(-1)!.n : undefined });
  }
  private async welcome(ws: WebSocket, store: Store, a: Guest, f: HelloFrame) {
    const key = await fingerprint(f.key);
    const found = await this.lookup(store, key);
    if (!found) {
      send(ws, offline());
      return close(ws);
    }
    const { state, receipt } = found;
    ws.serializeAttachment({
      kind: "visitor",
      key,
      ticket: a.ticket,
    } satisfies Visitor);
    if (receipt) {
      if (receipt.owner) {
        send(ws, offline(true));
        close(ws);
      }
      return;
    }
    const check = await this.admission(store, state, a.ticket);
    if (!check || !store.accepts(state, check.counts, check.availability)) return send(ws, offline());
    const history = await fingerprint(`${store.head.history}/${key}`),
      last = state?.local ?? 0;
    send(ws, {
      kind: "welcome",
      v: 1,
      history,
      last,
      answered_by: state?.chat.answered_by ?? "ai-agent",
      waiting: state?.chat.waiting ?? false,
    });
    if (state) this.replay(ws, store, f.history === history && f.after <= last ? f.after : 0);
    const writing = state && this.running.get(state.chat.id);
    if (writing && state.chat.waiting && state.chat.answered_by === "ai-agent")
      send(ws, { kind: "writing", id: writing });
    await this.schedule();
  }
  private async authenticate(ws: WebSocket, store: Store, a: Handshake, f: HelloPhoneFrame) {
    const phone = this.kv.get<Phone>(`phone/${f.phone}`);
    if (!phone || !(await validProof(phone.signing, f.signature, [a.random, site, f.phone])))
      return close(ws);
    this.kv.put(`phone/${f.phone}`, { ...phone, lastConnected: store.now });
    const floor = this.kv.get<number>("replay-floor") ?? 0;
    // A changed ready history is the wire signal to discard the old copy.
    // Do not rotate the outside recovery epoch for a phone-only reset.
    const epoch = store.head.history;
    const reset = floor ? await fingerprint(`${epoch}/${floor}`) : epoch;
    const covered = (f.after ?? 0) >= floor;
    const history = covered ? (f.history === reset ? reset : epoch) : f.history === epoch ? reset : epoch;
    ws.serializeAttachment({ kind: "paired", phone: f.phone, history } satisfies Paired);
    send(ws, { kind: "ready", history, last: store.last });
    await this.publishStatus(ws);
    if (f.after !== undefined && f.history === history && f.after <= store.last && f.after >= floor)
      this.replay(ws, store, f.after);
    await this.schedule();
  }
  async webSocketMessage(ws: WebSocket, message: string | ArrayBuffer) {
    return this.ctx.blockConcurrencyWhile(async () => {
      if (typeof message !== "string" || message.length > 32768 || ws.readyState !== WebSocket.OPEN)
        return close(ws);
      const a = attachment(ws),
        store = this.store();
      if (("until" in a && store.now >= a.until) || (a.kind === "paired" && !store.phone(a.phone)))
        return close(ws);
      const decoded = decode(message, a.kind === "guest" || a.kind === "visitor" ? "visitor" : "phone");
      if (decoded.verdict === "skip") return;
      if (decoded.verdict !== "ok") return close(ws);
      const f = decoded.frame;
      if (a.kind === "guest") return f.kind === "hello" ? this.welcome(ws, store, a, f) : close(ws);
      if (a.kind === "challenge")
        return f.kind === "hello-phone" ? this.authenticate(ws, store, a, f) : close(ws);
      if (a.kind === "visitor") {
        const found = await this.lookup(store, a.key);
        if (!found) {
          send(ws, offline());
          return close(ws);
        }
        const { state, receipt } = found;
        if (receipt) {
          if (receipt.owner) send(ws, offline(true));
          else if (f.kind === "delete" && receipt.call === f.call) send(ws, done(f.call));
          else send(ws, offline());
          return close(ws);
        }
        if (f.kind === "delete") {
          if (!state) {
            send(ws, denied(f.call, "deleted"));
            return close(ws);
          }
          await this.transact(store, () => store.erase(state.chat.id, f.call, false));
          return;
        }
        if (f.kind !== "say") return close(ws);
        const check = await this.admission(store, state, a.ticket);
        if (!check) return send(ws, offline());
        const result = await this.transact(store, () => {
          const answer = store.say(a.key, check.counts, f, check.availability);
          if (store.visible.length && a.ticket)
            expiring(this.kv, `turn/${store.byKey(a.key)!.chat.id}`, a.ticket, a.ticket.expires);
          return answer;
        });
        if (result.kind === "refused") return send(ws, result.why === "too-many" ? result : offline());
        if (!store.visible.length && a.replay === undefined) {
          const [echo] = store.replay(result.n! - 1, store.byKey(a.key)!.chat.id);
          send(ws, { kind: "visitor-events", items: [echo as VisitorEvent], more: false });
        }
        if (store.visible.length) await this.begin(store.byKey(a.key)!.chat.id, store.now);
        return;
      }
      const device = this.kv.get<Phone>(`phone/${a.phone}`)!;
      switch (f.kind) {
        case "load-messages":
        case "load-conversations":
          return send(ws, store.load(f));
        case "search-messages": {
          const result = await page(store, a.phone, f, a.cursor, a.history).catch(() => {
            diagnose("search");
            return { frame: denied(f.call, "too-old"), state: a.cursor };
          });
          ws.serializeAttachment({ ...a, cursor: result.state });
          return send(ws, result.frame);
        }
        case "open-site-chat": {
          const key = `switch/${a.phone}/${f.call}`;
          if (!this.kv.get(key)) {
            this.kv.put(key, true);
            await this.setOpen(f.open);
          }
          return send(ws, done(f.call));
        }
        case "unpair-me": {
          await this.transact(store, () => store.revoke(a.phone));
          send(ws, done(f.call));
          return this.disconnect(a.phone);
        }
        case "alert-address":
          this.kv.put(`phone/${a.phone}`, { ...device, service: f.service, address: f.address });
          return send(ws, done(f.call));
        case "test-alert":
          return send(ws, denied(f.call, "at-limit"));
        case "delete-conversation":
          return send(ws, await this.eraseForOwner(store, f.conversation, f.call));
        case "join":
        case "leave":
        case "say-phone":
        case "mark": {
          const result = await this.transact(store, () => store.act(a.phone, f, a.history));
          send(ws, result);
          if (f.kind === "leave" && store.emitted.length) {
            const state = store.state(f.conversation)!;
            if (!eligible(state, store.head.history, store.now)) return;
            const check = await this.admission(
              store,
              state,
              current<Ticket>(this.kv, `turn/${f.conversation}`, store.now),
            );
            if (!check || !store.accepts(state, check.counts, check.availability)) {
              for (const peer of this.sockets) {
                const tab = attachment(peer);
                if (tab.kind === "visitor" && tab.key === state.key) send(peer, offline());
              }
            } else await this.begin(f.conversation, store.now);
          }
          return;
        }
        case "hello":
        case "say":
        case "delete":
        case "hello-phone":
        case "done":
        case "refused":
        case "welcome":
        case "writing":
        case "offline":
        case "challenge":
        case "ready":
        case "answering":
        case "site-chat":
        case "events":
        case "conversations":
        case "messages":
        case "visitor-events":
        case "message-matches":
          return close(ws);
        default:
          f satisfies never;
      }
    });
  }
  async webSocketClose(ws: WebSocket, code: number) {
    // An interrupted connection is not a confirmed page closure. The live
    // deadline still applies if no tab returns.
    if (code !== 1000 && code !== 1001) return;
    // Hibernating sockets require the peer close to be acknowledged explicitly.
    ws.close(code);
    return this.ctx.blockConcurrencyWhile(async () => {
      const a = attachment(ws);
      if (a.kind !== "visitor") return;
      if (
        this.sockets.some((peer) => {
          const tab = attachment(peer);
          return (
            peer !== ws && peer.readyState === WebSocket.OPEN && tab.kind === "visitor" && tab.key === a.key
          );
        })
      )
        return;
      const store = this.store(),
        state = store.byKey(a.key);
      if (state) await this.transact(store, () => store.end(state.chat.id));
    });
  }
  private async setOpen(open: boolean) {
    this.kv.put("open", open);
    await this.publishStatus();
    await this.schedule();
  }
  private async eraseForOwner(store: Store, id: string, call: string) {
    const survivor = store.state(id) ? null : await this.dropped(id);
    if (store.state(id) || survivor) return this.transact(store, () => store.erase(id, call, true, survivor));
    const receipt = await this.outside.ownerReceipt(id);
    return receipt === undefined ? denied(call, "deleted") : done(call, receipt);
  }
  private async dropped(id: string) {
    return (await this.outside.decisions([id])).rows[0].survivor;
  }
  private disconnect(phone: string) {
    for (const ws of this.sockets) {
      const a = attachment(ws);
      if (a.kind === "paired" && a.phone === phone) close(ws);
    }
  }
  // Private binding operations. computer.ts admits the owner before it invokes
  // any of them. Test controls have no route.
  async admissionChanged() {
    return this.ctx.blockConcurrencyWhile(async () => {
      await this.publishStatus();
      this.work();
      await this.schedule();
    });
  }
  async commitSummary(job: Job, summary: Summary) {
    return this.locked((s) => this.transact(s, () => s.summary(job, summary)));
  }
  async commitAnswer(job: Job, id: string, text: string) {
    return this.locked((s) => this.transact(s, () => s.answer(job, id, text)));
  }
  async issueLink() {
    return this.ctx.blockConcurrencyWhile(async () => {
      const link = await issue(this.kv, Date.now());
      await this.schedule();
      return link;
    });
  }
  async unpair(phone: string) {
    return this.ctx.blockConcurrencyWhile(async () => {
      const store = this.store();
      const receipt = random(),
        proof = await fingerprint(receipt);
      const link = current<Link>(this.kv, "pair-link", store.now);
      const changed = await this.transact(store, () => store.revoke(phone, proof));
      this.disconnect(phone);
      return changed ? { receipt, unlinked: !!link && !link.receipt } : undefined;
    });
  }
  phones() {
    return [...this.kv.list<Phone>({ prefix: "phone/" })].map(([key, { name, pairedAt, lastConnected }]) => ({
      id: key.slice(6),
      name,
      pairedAt: pairedAt!,
      lastConnected,
    }));
  }
  async copyPage(request: CopyRequest) {
    return this.ctx.blockConcurrencyWhile(() => readCopy(this.store(), this.outside, request));
  }
  async chats(before?: number) {
    return this.ctx.blockConcurrencyWhile(async () =>
      this.store().load({ kind: "load-conversations", call: "list", before }, 100),
    );
  }
  async conversation(id: string, before?: number) {
    return this.ctx.blockConcurrencyWhile(async () => {
      const store = this.store(),
        chat = store.state(id)?.chat;
      if (!chat)
        return {
          deleted: (await this.outside.ownerReceipt(id)) !== undefined,
          dropped: !!(await this.dropped(id)),
        };
      if (chat.messages_kept === "deleted") return { chat, messages: [], more: false };
      const page = store.load({ kind: "load-messages", call: "show", conversation: id, before });
      return { chat, ...page };
    });
  }
  async remove(id: string) {
    return this.ctx.blockConcurrencyWhile(
      async () => (await this.eraseForOwner(this.store(), id, random())).kind === "done",
    );
  }
  async switchSite(open: boolean) {
    return this.ctx.blockConcurrencyWhile(async () => {
      await this.setOpen(open);
      return { asked: open, ...(await this.siteStatus()) };
    });
  }
  // An image from before the first start holds no history to reconcile, and the
  // object could never start again. The minute covers an approximate bookmark.
  private get earliest() {
    return Math.max(this.kv.get<number>("started")! + minute, Date.now() - 30 * day);
  }
  async loss(time: number) {
    return this.ctx.blockConcurrencyWhile(async () => {
      const { earliest } = this;
      const last = await this.outside.restoration();
      if (time < earliest || time > Date.now()) return { earliest, last };
      const phones = this.phones().filter((phone) => phone.pairedAt > time);
      return {
        ...this.store().since(time),
        phones: phones.map((phone) => phone.name),
        last,
      };
    });
  }
  async restoration() {
    return this.ctx.blockConcurrencyWhile(async () => this.outside.restoration());
  }
  // The local runtime keeps no earlier states. Its checks put their own copy back here.
  protected async rewind(time: number): Promise<() => Promise<unknown>> {
    const bookmark = await this.ctx.storage.getBookmarkForTime(time);
    return () => this.ctx.storage.onNextSessionRestoreBookmark(bookmark);
  }
  async restore(time: number, history: string) {
    return this.ctx.blockConcurrencyWhile(async () => {
      const at = Date.now();
      if (time < this.earliest || time > at) throw Error("Restore window");
      const goBack = await this.rewind(time);
      const phones = this.phones().map(({ id, name }) => ({ id, name }));
      const restoration = { history, time, at, open: this.kv.get<boolean>("open"), phones };
      await leave(this.ctx.storage, this.outside, restoration, goBack);
      this.ctx.abort();
    });
  }
}
