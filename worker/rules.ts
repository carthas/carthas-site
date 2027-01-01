import type {
  Conversation,
  DoneFrame,
  Event,
  Frame,
  JoinFrame,
  LeaveFrame,
  MarkFrame,
  Message,
  RefusedFrame,
  SayFrame,
  SayPhoneFrame,
  SiteChatFrame,
  Summary,
  VisitorEvent,
} from "../chat/generated/message_format.ts";
import { day, expiring, minute, serial, type KV } from "./keys.ts";
import type { Change, Deletion, Head, Pending, Survivor } from "./inventory.ts";
import { hasContact, withdraws } from "./agent/contact.ts";
import { fresh, identity, removed, sources, unchanged, type Memory } from "./agent/guide.ts";
import type { Notice } from "./mail.ts";

export type RecordState = {
  chat: Conversation;
  key?: string;
  local: number;
  turn: number;
  recent: number[];
  answers: number[];
  human: boolean;
  agent?: Memory;
  // The visitor's turn that the last summary, or the notice of a missing one, covers.
  covered?: number;
  summaryEvent?: number;
  openedEvent?: number;
};
export type Traffic = { times: number[]; key: string; hash: string };
export type Job = { id: string; history: string; generation: number; turn: number };
// A summary to write. Its tries and their hour survive a restart.
export type Due = { at: number; since: number; tries: number };
export type Posted = Notice & { stamp: string };
export type Availability = "ready" | "trouble" | "limit";
export type Result = DoneFrame | RefusedFrame;
export const denied = (call: string, why: RefusedFrame["why"]): RefusedFrame => ({
  kind: "refused",
  call,
  why,
});
export const done = (call: string, n?: number): DoneFrame => ({
  kind: "done",
  call,
  ...(n === undefined ? {} : { n }),
});
const within = (times: number[], now: number, span: number) => times.filter((t) => t > now - span);
const live = (id: string) => `live/${id}`;
const record = (id: string) => `chat/${id}`;
export const dueKey = (id: string) => `due/${id}`;
const detail = (id: string) => `detail/${id}/`;
const events = (n: number) => `event/${serial(n)}`;
const position = (chat: Conversation) => `list/${serial(chat.n)}`;
export const searchKey = (at: number, id: string, n: number) =>
  `search/${serial(Number.MAX_SAFE_INTEGER - at)}/${id}/${serial(Number.MAX_SAFE_INTEGER - n)}`;

export function active(state: RecordState | undefined, now: number) {
  return state?.chat.status === "live" && state.chat.last_message_at + 10 * minute > now;
}
export function eligible(state: RecordState, history: string, now: number): Job | undefined {
  const { chat, turn } = state;
  if (state.key && active(state, now) && chat.waiting && chat.answered_by === "ai-agent")
    return { id: chat.id, history, generation: chat.generation, turn };
}

// Every mutating call runs in one local transaction. A pending outside write
// fences all reads, broadcasts and later transactions until finish() succeeds.
export class Store {
  kv: KV;
  now: number;
  operation: string;
  emitted: Event[] = [];
  visible: VisitorEvent[] = [];
  // Off until somebody can send mail, so that no row waits for a sender.
  mailing = false;
  constructor(kv: KV, now: number, operation: string) {
    this.kv = kv;
    this.now = now;
    this.operation = operation;
  }
  get head() {
    return this.kv.get<Head>("head")!;
  }
  get last() {
    return this.kv.get<number>("last") ?? 0;
  }
  get pending() {
    return this.kv.get<Pending>("pending");
  }
  state(id: string) {
    return this.kv.get<RecordState>(record(id));
  }
  byKey(key: string) {
    const id = this.kv.get<string>(`key/${key}`);
    return id ? this.state(id) : undefined;
  }
  phone(id: string) {
    return !!this.kv.get(`phone/${id}`);
  }
  lines(id: string) {
    return [...this.kv.list<Message>({ prefix: `${detail(id)}message/` })].map(([, m]) => m);
  }
  // One row for each thing to say, so a newer one replaces an unsent older one.
  post(notice: Notice) {
    if (!this.mailing) return;
    const about = "chat" in notice ? notice.chat : notice.kind === "began" ? this.operation : "site";
    const kind = notice.kind === "back" ? "offline" : notice.kind === "missing" ? "summary" : notice.kind;
    this.kv.put<Posted>(`outbox/${kind}/${about}`, { ...notice, stamp: this.operation });
  }
  private summaryDue(state: RecordState) {
    if (state.turn > (state.covered ?? 0))
      this.kv.put<Due>(dueKey(state.chat.id), { at: this.now, since: this.now, tries: 0 });
  }
  // No summary will come for this turn. The chat stays, and the owner hears it.
  missing(job: Job) {
    const s = this.state(job.id);
    if (!s?.key || s.turn !== job.turn) return false;
    this.kv.delete(dueKey(job.id));
    this.kv.delete(`turn/${job.id}`);
    this.kv.put(record(job.id), { ...s, covered: s.turn });
    this.post({ kind: "missing", chat: job.id });
    return true;
  }
  revoke(phone: string, proof?: string) {
    const device = this.kv.get<{ name: string }>(`phone/${phone}`);
    if (!device) return false;
    this.stage({ action: "revoke", phone, name: device.name, proof, at: this.now });
    this.kv.delete(`phone/${phone}`);
    this.kv.delete("pair-link");
    return true;
  }
  stage(change: Change) {
    if (this.pending) throw Error("Unfinished commit");
    this.kv.put<Pending>("pending", { base: this.head, operation: this.operation, change });
  }
  finish(head: Head) {
    const p = this.pending;
    if (
      !p ||
      head.operation !== p.operation ||
      head.history !== p.base.history ||
      head.revision !== p.base.revision + 1
    )
      throw Error("No matching outside decision");
    if (p.change.action === "erase") {
      const d = p.change.deletion;
      const state = this.state(d.id);
      if (state) {
        this.wipe(state, d.summary);
        const e = this.append(state, d.summary ? "messages-deleted" : "conversation-deleted", {}, d.at);
        if (!d.summary) this.kv.delete(record(d.id));
        expiring(this.kv, `notice/${serial(e.n)}`, e.n, d.at + 60 * day);
      }
    }
    this.kv.put("head", head);
    this.kv.delete("pending");
  }
  site(availability: Availability, sender?: Traffic): SiteChatFrame {
    const starts = this.starts();
    const times = sender?.times ?? [];
    const limited =
      starts.length >= 60 ||
      [...this.kv.list<number>({ prefix: "live/" })].filter(([, at]) => at > this.now).length >= 20 ||
      times.length >= 10 ||
      within(times, this.now, 60 * minute).length >= 3;
    const cause =
      availability !== "ready"
        ? availability
        : limited
          ? "limit"
          : this.kv.get<boolean>("open") !== true
            ? "turned-off"
            : undefined;
    return cause ? { kind: "site-chat", open: false, cause } : { kind: "site-chat", open: true };
  }
  starts() {
    return within(this.kv.get<number[]>("starts") ?? [], this.now, day);
  }
  accepts(state: RecordState | undefined, sender: Traffic | undefined, availability: Availability) {
    if (state?.chat.answered_by === "answerer" && active(state, this.now)) return true;
    // Keep the history bounded even if messages outpace replies.
    if (state?.chat.answered_by === "ai-agent" && state.local >= 200) return false;
    if (availability !== "ready" || (state && within(state.answers, this.now, day).length >= 40))
      return false;
    return active(state, this.now) || (!!sender && this.site(availability, sender).open);
  }
  private append(state: RecordState, event: Event["event"], data: Partial<Event> = {}, at = this.now) {
    const c = state.chat,
      n = this.last + 1;
    const e: Event = { n, event, at, conversation: c.id, ...data };
    const root = detail(c.id);
    if (c.n) this.kv.delete(position(c));
    c.n = n;
    if (e.summary) state.summaryEvent = n;
    if (event === "opened") state.openedEvent = n;
    this.kv.put("last", n);
    this.kv.put(events(n), e);
    if (event !== "conversation-deleted") {
      this.kv.put(position(c), c.id);
      this.kv.put(`${root}event/${serial(n)}`, n);
      this.kv.put(record(c.id), state);
    }
    if (event === "message" || event === "joined" || event === "left") {
      const local = ++state.local;
      const item: VisitorEvent = { event, n: local };
      if (e.message) item.message = { ...e.message, n: local };
      this.kv.put(`${root}visitor/${serial(local)}`, item);
      this.visible.push(item);
      this.kv.put(record(c.id), state);
    }
    this.emitted.push(e);
    return e;
  }
  private forgetReply(state: RecordState) {
    this.stage({ action: "withdraw", id: state.chat.id, summary: !!state.chat.summary });
    this.removeDestination(state);
    this.kv.put(record(state.chat.id), state);
  }
  private removeDestination(state: RecordState) {
    const previous = state.chat.summary;
    if (!previous || !(previous.phone || previous.email)) return;
    delete previous.email;
    delete previous.phone;
    delete previous.reply_by;
    previous.version++;
    this.append(state, "summary", { summary: previous });
  }
  private message(state: RecordState, by: Message["by"], id: string, text: string, courtesy = false) {
    const c = state.chat,
      root = detail(c.id),
      n = this.last + 1;
    const message = { n, by, text, id, at: this.now };
    c.last_message_at = this.now;
    if (!courtesy) c.waiting = by === "visitor";
    const withdrawn = by === "visitor" && withdraws(text);
    if (by === "visitor" && !courtesy) {
      state.turn = n;
      // A message to a person must not become an answer to a pending question on Leave.
      if (c.answered_by === "answerer") {
        const agent = (state.agent ??= fresh());
        // The pending identity question is still on screen when a person joins.
        const privateAnswer =
          (agent.step === 18 || agent.step === 19) && agent.lastJoined?.generation !== c.generation;
        agent.lastJoined = { id, generation: c.generation };
        if (!privateAnswer && !withdrawn && !hasContact(text))
          agent.joined = [...(agent.joined ?? []), id].slice(-12);
      }
      this.kv.delete(dueKey(c.id));
    }
    if (by === "answerer") state.human = true;
    this.kv.put(`${root}id/${id}`, n);
    this.kv.put(`${root}message/${serial(n)}`, message);
    this.kv.put(searchKey(this.now, c.id, n), { id: c.id, n });
    if (c.status === "live") this.kv.put(live(c.id), this.now + 10 * minute);
    this.append(state, "message", { message, waiting: c.waiting });
    // A restore can leave a destination only in an older image or the home copy.
    // Only a brand-new registration is certain to have no previous choice.
    if (withdrawn && state.local > 1) {
      if (state.agent) state.agent.answers[19] = null;
      this.forgetReply(state);
    }
    if (by === "answerer" && c.summary?.reply_by !== undefined) {
      delete c.summary.reply_by;
      ++c.summary.version;
      this.append(state, "summary", { summary: c.summary });
    }
    return n;
  }
  say(key: string, sender: Traffic | undefined, frame: SayFrame, availability: Availability): Result {
    let s = this.byKey(key);
    const duplicate = s && this.kv.get<number>(`${detail(s.chat.id)}id/${frame.id}`);
    if (duplicate) {
      const local = this.kv.get<number>(`${detail(s!.chat.id)}echo/${frame.id}`);
      if (!local) return denied(frame.id, "code");
      const item = this.kv.get<VisitorEvent>(`${detail(s!.chat.id)}visitor/${serial(local)}`)!;
      return done(frame.id, item.n);
    }
    if (s?.chat.status === "live" && !active(s, this.now)) {
      this.end(s.chat.id);
      s = this.byKey(key);
    }
    if (!this.accepts(s, sender, availability)) return denied(frame.id, "at-limit");
    const recent = within(s?.recent ?? [], this.now, minute);
    if (recent.length >= 12) return denied(frame.id, "too-many");
    // A courtesy after confirmation is not another start or a new summary turn.
    const closing = s?.chat.answered_by === "ai-agent" && unchanged(s.agent, frame.text);
    if (!s || (s.chat.status === "ended" && !closing)) {
      if (!sender) return denied(frame.id, "at-limit");
      this.kv.put("starts", [...this.starts(), this.now]);
      expiring(this.kv, sender.key, { at: this.now, hash: sender.hash }, this.now + day);
    }
    if (!s) {
      const id = this.operation;
      s = {
        key,
        local: 0,
        turn: 0,
        recent: [],
        answers: [],
        human: false,
        chat: {
          id,
          n: 0,
          status: "live",
          answered_by: "ai-agent",
          began_at: this.now,
          last_message_at: this.now,
          new: true,
          messages_kept: "at-service",
          generation: 0,
          waiting: false,
        },
      };
      this.stage({ action: "register", id, key });
      this.kv.put(`key/${key}`, id);
      this.append(s, "began");
      this.post({ kind: "began", at: this.now });
    }
    if (!closing) {
      s.chat.status = "live";
      delete s.chat.ended_at;
    }
    s.recent = [...recent, this.now];
    this.message(s, "visitor", frame.id, frame.text, !!closing);
    const echo = s.local;
    this.kv.put(`${detail(s.chat.id)}echo/${frame.id}`, echo);
    const notice = closing || (s.chat.answered_by === "answerer" && withdraws(frame.text) && removed);
    if (notice) this.message(s, "ai-agent", this.operation, notice, true);
    return done(frame.id, echo);
  }
  end(id: string) {
    const s = this.state(id);
    if (s?.chat.status !== "live") return;
    s.chat.status = "ended";
    s.chat.ended_at = this.now;
    this.kv.delete(live(id));
    this.summaryDue(s);
    this.append(s, "ended");
  }
  idle() {
    for (const [key, until] of [...this.kv.list<number>({ prefix: "live/" })])
      if (until <= this.now) this.end(key.slice(5));
  }
  answer(job: Job, id: string, text: string, turn?: Memory) {
    const s = this.state(job.id);
    const expected = s && eligible(s, this.head.history, this.now);
    if (
      !s ||
      !expected ||
      job.history !== expected.history ||
      job.turn !== expected.turn ||
      job.generation !== expected.generation ||
      this.kv.get(`${detail(job.id)}id/${id}`)
    )
      return false;
    const times = within(s.answers, this.now, day);
    if (times.length >= 40) return false;
    s.answers = [...times, this.now];
    if (turn) {
      if (turn.person && !s.agent?.person) this.append(s, "wants-person");
      if ((s.agent?.answers[19] || s.agent?.step === 19) && s.agent.answers[19] !== turn.answers[19])
        this.forgetReply(s);
      s.agent = turn;
    }
    this.message(s, "ai-agent", id, text);
    if (turn?.confirmed) this.end(job.id);
    return true;
  }
  summary(job: Job, value: Summary) {
    const s = this.state(job.id);
    if (
      !s?.key ||
      s.turn !== job.turn ||
      this.head.history !== job.history ||
      s.chat.generation !== job.generation ||
      (s.chat.summary?.version ?? 0) + 1 !== value.version
    )
      return false;
    const visitors = this.lines(job.id).filter((m) => m.by === "visitor");
    const ids = new Set(sources(visitors, s.agent).map((m) => m.id));
    const destination = identity(visitors, s.agent);
    const summary = { ...value, facts: value.facts.filter((f) => ids.has(f.message_id)).slice(0, 12) };
    for (const field of ["email", "phone"] as const) {
      const v = value[field];
      if (!v || v !== destination[field]) delete summary[field];
    }
    if (s.human || !(summary.phone || summary.email)) delete summary.reply_by;
    delete summary.replied_at;
    if (s.chat.summary?.replied_at !== undefined) summary.replied_at = s.chat.summary.replied_at;
    s.chat.summary = summary;
    s.covered = s.turn;
    this.kv.delete(dueKey(job.id));
    if (s.chat.status === "ended") this.kv.delete(`turn/${job.id}`);
    this.append(s, "summary", { summary });
    this.post({ kind: "summary", chat: job.id });
    return true;
  }
  act(
    phone: string,
    f: JoinFrame | LeaveFrame | SayPhoneFrame | MarkFrame,
    history = this.head.history,
  ): Result {
    if (!this.phone(phone)) return denied(f.call, "code");
    let s = this.state(f.conversation);
    if (s?.chat.status === "live" && !active(s, this.now)) {
      this.end(f.conversation);
      s = this.state(f.conversation);
    }
    const root = detail(f.conversation);
    if (!s || (!s.key && f.kind !== "mark")) return denied(f.call, "deleted");
    const receipt = `${root}call/${f.kind}/${phone}/${f.call}`;
    const seen =
      this.kv.get<number>(receipt) ?? (f.kind === "say-phone" && this.kv.get<number>(`${root}id/${f.id}`));
    if (seen) {
      if (f.kind === "say-phone") {
        const accepted = this.kv.get<Message>(`${root}message/${serial(seen)}`);
        if (accepted?.by !== "answerer" || accepted.id !== f.id || accepted.text !== f.text)
          return denied(f.call, "code");
      }
      return done(f.call, seen);
    }
    if (f.history !== history) return denied(f.call, "too-old");
    const c = s.chat;
    let number: number | undefined;
    if (f.kind === "mark") {
      if (f.version !== (c.summary?.version ?? 0)) return denied(f.call, "too-old");
      if (f.as === "opened") {
        if (f.replied !== undefined) return denied(f.call, "code");
        if (c.new) {
          c.new = false;
          this.append(s, "opened");
        }
      } else {
        if (!c.summary) return denied(f.call, "too-old");
        if ((f.replied !== false) !== (c.summary.replied_at !== undefined)) {
          if (f.replied === false) delete c.summary.replied_at;
          else c.summary.replied_at = f.at;
          ++c.summary.version;
          this.append(s, "replied", { summary: c.summary });
        }
      }
    } else {
      if (f.generation !== c.generation || (f.kind !== "join" && c.answered_by !== "answerer"))
        return denied(f.call, "not-joined");
      if (f.kind === "say-phone") {
        if (f.until <= this.now || f.until > this.now + 2 * minute) return denied(f.call, "late");
        const recent = within(s.recent, this.now, minute);
        if (recent.length >= 12) return denied(f.call, "too-many");
        s.recent = [...recent, this.now];
        number = this.message(s, "answerer", f.id, f.text);
      } else if (f.kind === "leave" || c.answered_by !== "answerer") {
        c.answered_by = f.kind === "join" ? "answerer" : "ai-agent";
        ++c.generation;
        this.stage({
          action: "ownership",
          id: c.id,
          ownership: { generation: c.generation, answered_by: c.answered_by },
        });
        this.append(s, f.kind === "join" ? "joined" : "left", {
          generation: c.generation,
          waiting: c.waiting,
        });
      }
    }
    this.kv.put(receipt, number ?? c.n);
    return done(f.call, number ?? c.n);
  }
  // A chat that a restore dropped has no state here, only its survivor on the
  // outside list. Its deletion keeps a second restore from bringing it back.
  erase(id: string, call: string, owner: boolean, survivor?: Survivor | null): Result {
    const s = this.state(id);
    if (s ? !owner && !s.key : !survivor) return denied(call, "deleted");
    const n = s ? this.last + 1 : this.last;
    const deletion: Deletion = {
      id,
      key: s ? s.key : survivor?.scope === "keep" ? survivor.key : undefined,
      call,
      owner,
      n,
      summary: !owner && !!s?.chat.summary,
      at: this.now,
    };
    this.stage({ action: "erase", deletion });
    return done(call, n);
  }
  private wipe(s: RecordState, summaryOnly: boolean) {
    const c = s.chat,
      keep = summaryOnly && !!c.summary,
      root = detail(c.id);
    if (s.key) this.kv.delete(`key/${s.key}`);
    this.kv.delete(live(c.id));
    this.kv.delete(`turn/${c.id}`);
    this.kv.delete(dueKey(c.id));
    if (!keep) this.kv.delete(`outbox/summary/${c.id}`);
    this.kv.delete(position(c));
    let startAfter: string | undefined;
    for (;;) {
      const rows: [string, unknown][] = [...this.kv.list({ prefix: root, startAfter, limit: 50 })];
      if (!rows.length) break;
      startAfter = rows.at(-1)![0];
      for (const [key, value] of rows) {
        if (keep && key.startsWith(`${root}call/mark/`)) continue;
        if (key.startsWith(`${root}event/`)) {
          // A returning phone needs both the last revision and the independent
          // opened mark at their original positions, even if it missed erasure.
          if (keep && (value === s.summaryEvent || value === s.openedEvent)) continue;
          this.kv.delete(events(value as number));
        }
        if (key.startsWith(`${root}message/`)) {
          const m = value as Message;
          this.kv.delete(searchKey(m.at, c.id, m.n));
        }
        this.kv.delete(key);
      }
    }
    this.kv.delete(record(c.id));
    if (keep) {
      delete s.key;
      delete s.agent;
      delete s.covered;
      Object.assign(s, { local: 0, turn: 0, recent: [], answers: [] });
      Object.assign(c, {
        status: "ended",
        ended_at: c.ended_at ?? this.now,
        messages_kept: "deleted",
        waiting: false,
        answered_by: "ai-agent",
        generation: 0,
      });
      this.kv.put(record(c.id), s);
      this.kv.put(position(c), c.id);
    }
  }
  // Whether this image had brought back something that was deleted.
  reconcile(id: string, row: Survivor | null) {
    const s = this.state(id)!;
    // Compare against the image, not its event numbers: those can repeat after
    // a restore. A new destination in a later image survives this same cutoff.
    if (row?.withdrawn !== undefined && this.head.revision < row.withdrawn) {
      if (s.agent?.answers[19]) s.agent.answers[19] = null;
      this.removeDestination(s);
    }
    if (!row || row.scope === "summary-only") {
      const back = !!s.key || !row;
      if (back) this.wipe(s, !!row);
      return back;
    }
    if (row.key !== s.key || row.generation < s.chat.generation) throw Error("Uncertain ownership");
    const changed = row.answered_by !== s.chat.answered_by;
    s.chat.generation = row.generation;
    s.chat.answered_by = row.answered_by;
    if (changed)
      this.append(s, row.answered_by === "answerer" ? "joined" : "left", {
        generation: row.generation,
        waiting: s.chat.waiting,
      });
    else this.kv.put(record(id), s);
    return false;
  }
  // What a restore to this moment gives up. Reading stops at 10,000 events and as many chats.
  // Chats are read from the list, because one that keeps only its summary has no event of its start.
  since(time: number) {
    const limit = 10_000;
    let read = 0,
      messages = 0;
    for (const [, e] of this.kv.list<Event>({ prefix: "event/", reverse: true, limit })) {
      if (e.at <= time) break;
      ++read;
      if (e.event === "message") ++messages;
    }
    const listed = [...this.kv.list<string>({ prefix: "list/", reverse: true, limit })];
    const chats = listed.filter(([, id]) => this.state(id)!.chat.began_at > time).length;
    return { chats, messages, more: read === limit || listed.length === limit };
  }
  replay(after: number, id?: string) {
    const prefix = id ? `${detail(id)}visitor/` : "event/";
    return [
      ...this.kv.list<Event | VisitorEvent>({ prefix, startAfter: prefix + serial(after), limit: 101 }),
    ].map(([, e]) => e);
  }
  load(f: Extract<Frame, { kind: "load-messages" | "load-conversations" }>, most?: number): Frame {
    const messages = f.kind === "load-messages",
      limit = most ?? (messages ? 50 : 25);
    const prefix = messages ? `${detail(f.conversation)}message/` : "list/";
    const opts = {
      prefix,
      reverse: true,
      limit: limit + 1,
      ...(f.before === undefined ? {} : { end: prefix + serial(f.before) }),
    };
    if (messages) {
      if (!this.state(f.conversation)?.key) return denied(f.call, "deleted");
      const rows = [...this.kv.list<Message>(opts)];
      return {
        kind: "messages",
        call: f.call,
        conversation: f.conversation,
        messages: rows.slice(0, limit).map(([, m]) => m),
        more: rows.length > limit,
      };
    }
    const rows = [...this.kv.list<string>(opts)];
    return {
      kind: "conversations",
      call: f.call,
      conversations: rows.slice(0, limit).map(([, id]) => this.state(id)!.chat),
      more: rows.length > limit,
    };
  }
}
