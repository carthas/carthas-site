// AC-app-107/125: the control plane belongs only to the local test entrypoint.
import { Chat, Outside, route, type Env } from "../../worker/store.ts";
import { eligible, Store } from "../../worker/rules.ts";
import type { Mail } from "../../worker/owner.ts";
import { day, expire, fingerprint, minute, random } from "../../worker/keys.ts";
import type { SayFrame, Summary } from "../../chat/generated/message_format.ts";

// AC-app-114: capture at the log sink, not at the caller of the operation.
const errors: unknown[][] = [];
console.error = (...items: unknown[]) => errors.push(items);
let lastAgent: string | null = null;

export class TestOutside extends Outside {
  expireDeletions() {
    const kv = this.ctx.storage.kv;
    const later = Date.now() + 61 * day;
    while ((expire(kv, later) ?? Infinity) <= later) continue;
    return [...kv.list({ prefix: "deleted/" })].length;
  }
  private at?: number;
  protected get alarmNow() {
    return this.at ?? super.alarmNow;
  }
  async checkCopy(offset: number, fail: boolean) {
    const { key, last } = this.copies();
    const base = Math.max(key!.since, last?.at ?? 0);
    type Letter = Parameters<NonNullable<Env["MAIL"]>["send"]>[0];
    const delivered: Letter[] = [];
    let attempts = 0;
    const bindings = this.env;
    this.env = {
      ...bindings,
      MAIL: {
        async send(letter) {
          attempts++;
          if (fail) throw Error("Test inbox unavailable");
          delivered.push(letter);
        },
      },
    };
    this.at = base + offset;
    try {
      await this.alarm();
    } finally {
      this.at = undefined;
      this.env = bindings;
    }
    return {
      base,
      attempts,
      delivered,
      due: this.ctx.storage.kv.get<number>("copy-due"),
      alarm: await this.ctx.storage.getAlarm(),
    };
  }
  fail() {
    this.ctx.storage.kv.put("fail", true);
  }
  lookup(key: string) {
    if (this.ctx.storage.kv.delete("fail")) throw Error("private-store-marker");
    return super.lookup(key);
  }
}
// Kept outside the object, as Cloudflare's copies are, so it outlives a restart.
let images: { at: number; rows: [string, unknown][] }[] = [];
const letters: Mail[] = [];
type MailFault = "refuses" | "none";
let mailFault: MailFault = "none";
// Names of the stored moments that a test may let pass at once.
type Moment = "live" | "mail";
export class TestChat extends Chat {
  constructor(ctx: DurableObjectState, env: TestEnv) {
    const inbox = {
      send: async (mail: Mail) => {
        if (mailFault === "refuses") throw Error(`private-mail-marker ${mail.text}`);
        // A real sender takes a moment, in which the next notice may arrive.
        await new Promise((resolve) => setTimeout(resolve, 20));
        letters.push(mail);
      },
    };
    super(ctx, env.GUIDE ? { ...env, MAIL: inbox, OWNER_ADDRESS: "owner@example.com" } : env);
  }
  // The store's own journeys stay free of the agent's frames and answers.
  protected async begin(id: string) {
    if ((this.env as TestEnv).GUIDE) await super.begin(id);
  }
  async wakes() {
    // An earlier handshake alarm could mask a missing retry on a fresh schedule.
    await this.ctx.storage.deleteAlarm();
    await this.schedule();
    const at = await this.ctx.storage.getAlarm();
    return at === null ? null : at - Date.now();
  }
  restart() {
    this.ctx.abort();
  }
  letters() {
    return letters;
  }
  breakMail(fault: MailFault) {
    mailFault = fault;
  }
  async pass(moment: Moment) {
    const kv = this.ctx.storage.kv,
      now = Date.now();
    if (moment === "mail") kv.put("mail-retry", now);
    else for (const [key] of [...kv.list({ prefix: "live/" })]) kv.put(key, now);
    // An alarm that rings is no longer set.
    await this.ctx.storage.deleteAlarm();
    await super.alarm();
  }
  private stuck = false;
  private paused = false;
  private entered = false;
  private announce?: () => void;
  async uploading() {
    if (!this.entered)
      await new Promise<void>((resolve) => {
        this.announce = resolve;
      });
  }
  async fetch(req: Request) {
    if (req.headers.has("x-test-upload")) {
      this.entered = true;
      this.announce?.();
    }
    return super.fetch(req);
  }
  async alarm() {
    if (!this.paused) await super.alarm();
  }
  async resume() {
    this.paused = false;
    await super.alarm();
  }
  snapshot() {
    // Old enough that the 30 days are the limit, not the store's own start.
    this.ctx.storage.kv.put("started", Date.now() - 40 * day);
    images.push({ at: Date.now(), rows: [...this.ctx.storage.kv.list()] });
  }
  /** Moves the earliest moment past every copy. */
  young() {
    this.ctx.storage.kv.put("started", Date.now());
  }
  diagnostics() {
    return errors;
  }
  corruptSearch() {
    const kv = this.ctx.storage.kv;
    for (const [key] of kv.list({ prefix: "detail/" }))
      if (key.includes("/message/")) {
        const message = kv.get<{ text: string }>(key)!;
        kv.put(key, { ...message, text: { marker: "private-message-marker" } });
      }
  }
  expireNotices() {
    const kv = this.ctx.storage.kv;
    while ((expire(kv, Date.now() + 61 * day) ?? Infinity) <= Date.now() + 61 * day) continue;
  }
  // AC-app-104: the service's own restore runs, restart included. Only the
  // copy that comes back is an earlier image, not one Cloudflare kept.
  protected async rewind(time: number) {
    const { kv } = this.ctx.storage;
    const rows = images.filter(({ at }) => at <= time).at(-1)?.rows ?? [];
    return async () => {
      if (this.stuck) return;
      this.ctx.storage.transactionSync(() => {
        for (const [key] of [...kv.list()]) kv.delete(key);
        for (const [key, value] of rows) kv.put(key, value);
      });
      await this.ctx.storage.sync();
    };
  }
  stick() {
    this.stuck = true;
  }
  summarize(id: string, value: Summary) {
    const store = new Store(this.ctx.storage.kv, Date.now(), crypto.randomUUID());
    const state = store.state(id)!;
    return this.transact(store, () =>
      store.summary(
        { id, history: store.head.history, turn: state.turn, generation: state.chat.generation },
        value,
      ),
    );
  }
  async guide(id: string) {
    await super.begin(id);
  }
  async answer(id: string, text: string) {
    const store = new Store(this.ctx.storage.kv, Date.now(), crypto.randomUUID());
    const job = eligible(store.state(id)!, store.head.history, store.now)!;
    return this.transact(store, () => [store.answer(job, "first", text), store.answer(job, "late", text)]);
  }
  cap(id: string) {
    const kv = this.ctx.storage.kv;
    const state = new Store(kv, Date.now(), random()).state(id)!;
    state.answers = Array(40).fill(Date.now());
    kv.put(`chat/${id}`, state);
  }
  // The receipt reaches a phone in its last alert, which these checks do not send.
  receipt?: string;
  async unpair(phone: string) {
    const result = await super.unpair(phone);
    this.receipt = result?.receipt;
    return result;
  }
  lastReceipt() {
    return this.receipt;
  }
  async populate(key: string, visitor: SayFrame, phone: string, ended = 0, events = 263, leave = false) {
    this.paused = true;
    const kv = this.ctx.storage.kv,
      outside = this.env.OUTSIDE.getByName("outside");
    for (let i = -ended; i < 19; i++) {
      const chat = crypto.randomUUID(),
        count = i === 0 ? events + Number(leave) : 1;
      const visitorKey = await fingerprint(i === 0 ? key : crypto.randomUUID());
      for (let n = 0; n < count; n++) {
        // The ended ones began hours apart, or the limit on starts would refuse them.
        const at = Date.now() - (count - n - 1) * 6000 + Math.min(i, 0) * 180 * minute;
        // A real Join lets the long conversation cross both replay page boundaries.
        if (n === 1 || (leave && n === count - 1 && i === 0)) {
          const change = new Store(kv, at, crypto.randomUUID());
          change.act(phone, {
            kind: n === 1 ? "join" : "leave",
            call: n === 1 ? "join" : "leave",
            conversation: chat,
            generation: n === 1 ? 0 : 1,
            history: change.head.history,
          });
          change.finish(await outside.apply(change.pending!));
          continue;
        }
        const s = new Store(kv, at, chat);
        const result = s.say(
          visitorKey,
          { key: `start/${chat}`, times: [], hash: chat },
          { ...visitor, id: `question-${n}` },
        );
        if (result.kind !== "done") throw Error("Fixture refused");
        if (s.pending) s.finish(await outside.apply(s.pending));
        if (i < 0) new Store(kv, at, `end ${chat}`).end(chat);
      }
    }
  }
}
interface TestEnv extends Env {
  GUIDE?: string;
  TEST_CHAT: DurableObjectNamespace<TestChat>;
  TEST_OUTSIDE: DurableObjectNamespace<TestOutside>;
}
async function rollBack(env: TestEnv) {
  const history = random();
  await env.TEST_CHAT.getByName("chat")
    .restore(Date.now(), history)
    .catch(() => undefined);
  const result = await env.TEST_CHAT.getByName("chat").restoration();
  return result?.history === history && result.outcome?.went ? history : undefined;
}
export default {
  async fetch(req: Request, env: TestEnv) {
    const path = new URL(req.url).pathname;
    const chat = env.TEST_CHAT.getByName("chat"),
      outside = env.TEST_OUTSIDE.getByName("outside");
    switch (path) {
      case "/api/computer":
        lastAgent = req.headers.get("User-Agent");
        return route(req, env);
      case "/copy-agent":
        return Response.json(lastAgent);
      case "/expire-deletions":
        return Response.json(await outside.expireDeletions());
      case "/copy-warning": {
        const { offset, fail } = await req.json<{ offset: number; fail: boolean }>();
        return Response.json(await outside.checkCopy(offset, fail));
      }
      case "/uploading":
        await chat.uploading();
        break;
      case "/enable":
        await chat.switchSite(true);
        break;
      case "/pass":
        await chat.pass(await req.json<Moment>());
        break;
      case "/wakes":
        return Response.json(await chat.wakes());
      case "/restart":
        await chat.restart().catch(() => undefined);
        break;
      case "/mail-fault":
        await chat.breakMail(await req.json<MailFault>());
        break;
      case "/letters":
        return Response.json(await chat.letters());
      case "/snapshot":
        await chat.snapshot();
        break;
      case "/young":
        await chat.young();
        break;
      case "/stick":
        await chat.stick();
        break;
      case "/rollback":
        return Response.json(await rollBack(env));
      case "/receipt":
        return Response.json(await chat.lastReceipt());
      case "/link":
        return Response.json(await chat.issueLink());
      case "/summary": {
        const { id, value } = await req.json<{ id: string; value: Summary }>();
        return Response.json(await chat.summarize(id, value));
      }
      case "/guide":
        await chat.guide(await req.json<string>());
        break;
      case "/answer": {
        const { id, text } = await req.json<{ id: string; text: string }>();
        return Response.json(await chat.answer(id, text));
      }
      case "/cap":
        await chat.cap(await req.json<string>());
        break;
      case "/expire":
        await chat.expireNotices();
        break;
      case "/fail":
        await outside.fail();
        await chat.corruptSearch();
        break;
      case "/diagnostics":
        return Response.json(await chat.diagnostics());
      case "/resume":
        await chat.resume();
        break;
      case "/populate": {
        const { key, visitor, phone, ended, events, leave } = await req.json<{
          key: string;
          visitor: SayFrame;
          phone: string;
          ended?: number;
          events?: number;
          leave?: boolean;
        }>();
        await chat.populate(key, visitor, phone, ended, events, leave);
        break;
      }
      default:
        return route(req, env);
    }
    return Response.json(true);
  },
};
