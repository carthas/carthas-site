/** The chat service's rules of order, and a check of them in every order of a small set of happenings.
Run: node check_order_rules.ts [name of a planted fault] [seconds] [deepest order]
The build replaces the class Service with the real one and keeps the check. One minute of this model is one step of the clock.

The rules, in plain words:
1. The guide never writes while the answerer is in the chat.
2. The answerer's message is taken only before its last moment and only while they are joined.
3. A message with one id is stored once, however often it arrives.
4. Publish each deletion once. A repeat does nothing. Only an owner can remove a summary left by a visitor.
   Never restore or send deleted words.
5. A phone that was away ends up with the same conversations as a phone that never was.
6. A surviving join lasts until confirmed Leave. Only the latest live unanswered turn can resume guide work.
7. A phone that was unpaired stays shut out, also after a restore. */
export {};
declare const process: { argv: string[]; exit(code: number): never };

const SEND_MINUTES = 2;
type Pending = { action: "leave" | "send"; history: number; generation: number; pressed: number };
const FAULT = process.argv[2] ?? "", SECONDS = Number(process.argv[3] ?? 50), DEEPEST = Number(process.argv[4] ?? 6);
type By = "visitor" | "ai-agent" | "answerer";
type Event = { n: number; event: string; id?: string; by?: By; words?: true };
type Chat = { joined: boolean; generation: number; turn: number; answered: number; waits: boolean; live: boolean; summary: boolean };
class Refused extends Error {}

class Service {
  /** Ownership, deletions and revocations survive rollback. History changes even when the loaded bytes match. */
  history = 0;
  last = 0;
  events = new Map<number, Event>();
  ids = new Map<string, number>();
  c: Chat | null = null;
  phones = new Set(["p", "q"]);
  gone: "messages" | "all" | null = null;
  unpaired = new Set<string>();
  copy(): Service {
    const s = new Service();
    s.history = this.history; s.last = this.last; s.events = new Map(this.events); s.ids = new Map(this.ids); s.c = this.c && { ...this.c };
    s.phones = new Set(this.phones); s.gone = this.gone; s.unpaired = new Set(this.unpaired);
    return s;
  }
  add(event: string, more: Partial<Event> = {}): Event { const e = { n: ++this.last, event, ...more }; this.events.set(e.n, e); return e; }
  open(): Chat { if (this.gone || !this.c) throw new Refused(); return this.c; }
  visitorSays(mid: string): Event[] {
    if (this.gone) throw new Refused();
    if (this.ids.has(mid) && FAULT !== "twice") return [];
    const out: Event[] = [];
    if (!this.c) { this.c = { joined: false, generation: 0, turn: 0, answered: 0, waits: false, live: true, summary: false }; out.push(this.add("began")); }
    const e = this.add("message", { id: mid, by: "visitor", words: true });
    this.ids.set(mid, e.n);
    Object.assign(this.c, { turn: e.n, waits: true, live: true });
    return [...out, e];
  }
  agentSays(turn: number, generation: number, history: number): Event[] {
    if (history !== this.history && FAULT !== "oldhistory") return [];
    if (FAULT === "ghost" && this.gone) return [this.add("message", { id: `a${turn}`, by: "ai-agent", words: true })];
    if (this.gone || !this.c) return [];
    if ((this.c.joined && FAULT !== "talkover") || (generation !== this.c.generation && FAULT !== "talkover" && FAULT !== "oldjob") || !this.c.live || !this.c.waits || this.c.turn !== turn || this.c.answered === turn) return [];
    Object.assign(this.c, { answered: turn, waits: false });
    return [this.add("message", { id: `a${turn}`, by: "ai-agent", words: true })];
  }
  join(): Event[] {
    const c = this.open();
    if (c.joined) return [];
    c.joined = true;
    c.generation++;
    return [this.add("joined")];
  }
  leave(generation: number): Event[] {
    const c = this.open();
    if (!c.joined || (generation !== c.generation && FAULT !== "stale")) return [];
    c.joined = false;
    c.generation++;
    return [this.add("left")];
  }
  ownerSays(mid: string, until: number, now: number, generation: number): Event[] {
    if (this.ids.has(mid) && !this.gone) return [];
    const c = this.open();
    if (now >= until && FAULT !== "late") throw new Refused();
    if (!c.joined || (generation !== c.generation && FAULT !== "expired")) throw new Refused();
    const e = this.add("message", { id: mid, by: "answerer", words: true });
    this.ids.set(mid, e.n);
    Object.assign(c, { waits: false, answered: c.turn });
    return [e];
  }
  deliver(order: Pending, now: number): Event[] {
    if (!this.phones.has("p") && FAULT !== "revoked") throw new Refused();
    if (order.history !== this.history && FAULT !== "oldqueue") throw new Refused();
    if (order.action === "leave") return this.leave(order.generation);
    return this.ownerSays("o1", order.pressed + SEND_MINUTES, now, order.generation);
  }
  ended(): Event[] { this.open().live = false; return [this.add("ended")]; }
  summary(): Event[] {
    if (!this.c || (this.gone && FAULT !== "latesummary")) return [];
    this.c.summary = true;
    return [this.add("summary")];
  }
  delete(by: "visitor" | "answerer"): Event[] {
    if (!this.c || this.gone === "all") return [];
    if (by === "visitor" && this.gone === "messages" && FAULT !== "repeat") return [];
    if (FAULT === "refuse-delete" && by === "answerer" && this.gone === "messages") this.open();
    this.gone = by === "visitor" && this.c.summary ? "messages" : "all"; // the outside list comes first
    this.wipe();
    return [this.add(this.gone === "messages" ? "messages-deleted" : "conversation-deleted")];
  }
  // Restores also apply the erasure but must not republish the original transition.
  wipe(): void {
    const keep = this.gone === "messages" && !!this.c?.summary;
    for (const [n, e] of this.events) if (!keep || e.event !== "summary") this.events.delete(n);
    this.ids.clear();
    if (keep && this.c) Object.assign(this.c, { joined: false, generation: 0, waits: false, live: false });
    else this.c = null;
  }
  /** Runs before anybody is answered, at every start. */
  startAgain(): void {
    if (FAULT !== "restore" && this.gone) this.wipe();
    if (FAULT !== "restorephone") for (const p of this.unpaired) this.phones.delete(p);
  }
}

type View = { messages: string[]; summary: boolean; joined: boolean };
const EMPTY: View = { messages: [], summary: false, joined: false };
function view(v: View, events: Iterable<Event>): View {
  let messages = new Set(v.messages), { summary, joined } = v;
  for (const e of events) {
    if (e.event === "message") messages.add(`${e.id} ${e.by}`);
    else if (e.event === "summary") summary = true;
    else if (e.event === "joined" || e.event === "left") joined = e.event === "joined";
    else if (e.event === "messages-deleted") { messages = new Set(); joined = false; }
    else if (e.event === "conversation-deleted") { messages = new Set(); summary = joined = false; }
  }
  return { messages: [...messages].sort(), summary, joined };
}

type Job = [turn: number, generation: number, history: number];
type Op = ["visitor", string] | ["agent", ...Job] | ["answerer"] | ["delete", "visitor" | "answerer"]
  | ["press", Pending["action"]] | ["deliver"]
  | ["join"] | ["leave", number] | ["minute"] | ["ends"] | ["summary"] | ["unpair"] | ["copy"] | ["restore"] | ["comes-back"];
type World = { s: Service; now: number; asked: Job[]; queued: Pending | null; here: View; away: View; seen: number; same: boolean; copy: Service | null; restored: boolean; writes: boolean };
const start = (): World => ({ s: new Service(), now: 0, asked: [], queued: null, here: EMPTY, away: EMPTY, seen: 0, same: true, copy: null, restored: false, writes: false });
const same = (a: View, b: View) => JSON.stringify(a) === JSON.stringify(b);
type Path = { op: Op; before: Path } | null;
function stop(what: string, path: Path): never {
  const ops: string[] = [];
  for (let p = path; p; p = p.before) ops.unshift(p.op.join(" "));
  console.log("BROKEN:", what, "by", ops.join(" > "));
  process.exit(1);
}

function step(from: World, op: Op, path: Path): World {
  const w: World = { ...from, s: from.s.copy() };
  let s = w.s, first = s.last, out: Event[] = [];
  const c = s.c && { ...s.c };
  try {
    switch (op[0]) {
      case "visitor": out = s.visitorSays(op[1]); break;
      case "agent":
        w.asked = w.asked.filter(([id, g, h]) => id !== op[1] || g !== op[2] || h !== op[3]);
        out = s.agentSays(op[1], op[2], op[3]);
        if (out.length && s.history !== op[3]) stop("a guide job crossed a restore", path);
        if (out.length && c && (!c.live || !c.waits || c.turn !== op[1])) stop("no live pending turn", path);
        if (out.length && c && c.generation !== op[2]) stop("a cancelled guide job resumed", path);
        if (out.length && c?.joined) stop("the guide wrote while the answerer was in the chat", path);
        break;
      case "join": out = s.join(); break;
      case "leave": out = s.leave(op[1]);
        if (out.length && c?.generation !== op[1]) stop("stale Leave", path);
        if (c?.joined && !s.gone && c.generation === op[1] && !out.length) stop("ignored current Leave", path);
        break;
      case "answerer":
        out = s.ownerSays("o2", w.now + SEND_MINUTES, w.now, c!.generation);
        break;
      case "press":
        w.queued = { action: op[1], history: s.history, generation: c!.generation, pressed: w.now };
        break;
      case "deliver": {
        const order = w.queued!;
        w.queued = null;
        const duplicate = s.ids.has("o1");
        try {
          out = s.deliver(order, w.now);
        } catch (error) {
          if (!(error instanceof Refused)) throw error;
        }
        const current = !s.gone && c?.joined && c.generation === order.generation &&
          order.history === s.history && s.phones.has("p");
        const timely = w.now - order.pressed < 2;
        const expected = Boolean(current && (order.action === "leave" || (!duplicate && timely)));
        if (!!out.length !== expected) stop("wrong queued " + order.action + " outcome", path);
        break;
      }
      case "minute":
        w.now++;
        if (FAULT === "timer" && w.now === 3 && c?.joined) out = s.leave(c.generation);
        break;
      case "ends": out = s.ended(); w.writes = true; break;
      case "summary": w.writes = false; out = s.summary(); break;
      case "delete": out = s.delete(op[1]); break;
      case "unpair": s.unpaired.add("p"); s.phones.delete("p"); break;
      case "copy": w.copy = s.copy(); break;
      case "restore": {
        const old = w.copy!.copy();
        old.gone = s.gone; old.unpaired = s.unpaired; old.history = s.history + 1;
        if (c && old.c && !s.gone && FAULT !== "rollback") {
          if (c.joined !== old.c.joined) old.add(c.joined ? "joined" : "left");
          old.c.joined = c.joined;
          old.c.generation = c.generation;
        }
        w.s = s = old;
        const beforeRecovery = s.last;
        s.startAgain();
        if (s.gone && s.last !== beforeRecovery) stop("recovery repeated a deletion notice", path);
        Object.assign(w, { restored: true, same: false, here: view(EMPTY, s.events.values()), writes: false });
        first = s.last;
        break;
      }
      case "comes-back": {
        const after = w.seen + (FAULT === "skip" && w.seen ? 1 : 0);
        w.away = view(w.same ? w.away : EMPTY, [...s.events.values()].filter(e => !w.same || e.n > after));
        w.same = true;
        w.seen = s.last;
        if (!same(w.away, w.here)) stop("a phone that was away shows something else", path);
      }
    }
  } catch (e) { if (!(e instanceof Refused)) throw e; out = []; }
  const fresh = out.filter(e => e.n > first), now = s.c;
  // A refused deletion also reaches the postconditions: the phone view alone cannot detect a missing notice.
  if (op[0] === "delete") {
    const notice = (kind: string) => out.length === 1 && s.last === first + 1 &&
      out[0].n === s.last && out[0].event === kind && s.events.get(s.last)?.event === kind;
    if (!c || (op[1] === "visitor" && from.s.gone === "messages")) {
      if (out.length || s.last !== first || s.gone !== from.s.gone || now?.summary !== c?.summary)
        stop("repeated deletion changed the conversation", path);
    } else if (op[1] === "answerer" || !c.summary) {
      if (!notice("conversation-deleted") || now !== null || s.gone !== "all")
        stop("conversation deletion left data or missed its notice", path);
    } else if (!notice("messages-deleted") || !now?.summary || s.gone !== "messages") {
      stop("visitor deletion lost a summary or missed its notice", path);
    }
  }
  w.here = view(w.here, fresh);
  if (now && !s.gone) {
    if (c) {
      const leaving = op[0] === "leave" || (op[0] === "deliver" && from.queued?.action === "leave");
      const joining = op[0] === "join" && !c.joined;
      const left = leaving && out.length > 0;
      if (now.joined !== (joining || (c.joined && !left)) ||
          now.generation !== c.generation + Number(joining || left)) stop("unconfirmed ownership change", path);
    }
    if (!now.joined && now.live && now.waits && FAULT !== "stuck" &&
        !w.asked.some(([id, g, h]) => id === now.turn && g === now.generation && h === s.history))
      w.asked = [...w.asked, [now.turn, now.generation, s.history]];
  }
  const all = [...s.events.values()], ids = all.filter(e => e.event === "message").map(e => e.id);
  if (ids.length !== new Set(ids).size) stop("one message is stored twice", path);
  if (s.gone && [...all, ...fresh].some(e => e.words)) stop("words of a deleted conversation are there again", path);
  if (s.gone && op[0] !== "delete" && fresh.some(e => e.event === "summary")) stop("a summary was written after the delete", path);
  if (now && !s.gone && now.waits && now.live && !now.joined &&
      !w.asked.some(([id, g, h]) => id === now.turn && g === now.generation && h === s.history)) stop("missing guide work", path);
  if (s.unpaired.has("p") && s.phones.has("p")) stop("an unpaired phone is let in again", path);
  return w;
}

function* happenings(w: World): Generator<Op> {
  yield* [["visitor", "m1"], ["visitor", "m2"], ["join"], ["comes-back"], ["delete", "visitor"], ["delete", "answerer"], ["ends"]] as Op[];
  // Phone q acts immediately. Phone p can disconnect after Send or Leave and later deliver the old request.
  if (w.s.c?.joined) {
    yield ["leave", w.s.c.generation];
    yield ["answerer"];
    if (!w.queued && w.s.phones.has("p")) {
      yield ["press", "leave"];
      yield ["press", "send"];
    }
  }
  if (w.queued) yield ["deliver"];
  for (const job of w.asked) yield ["agent", ...job];
  if (w.writes) yield ["summary"];
  if (w.now < 5) { yield ["minute"]; }
  if (w.s.phones.has("p")) yield ["unpair"];
  if (!w.copy) yield ["copy"];
  else if (!w.restored) yield ["restore"];
}
const flat = (s: Service | null) => s && [s.history, s.last, [...s.events.values()], [...s.ids], s.c, [...s.phones], s.gone, [...s.unpaired]];
const key = (w: World) => JSON.stringify([flat(w.s), flat(w.copy), w.now, w.asked, w.queued, w.here, w.away, w.seen, w.same, w.restored, w.writes]);

const seen = new Set([key(start())]), t0 = Date.now();
let front: [World, Path][] = [[start(), null]], steps = 0, deep = 0;
const held = (rest: string) => { console.log(`HELD: ${steps.toLocaleString("en-US")} steps between ${seen.size.toLocaleString("en-US")} situations; every order of up to ${deep} happenings${rest}`); process.exit(0); };
while (front.length && deep < DEEPEST) {
  const next: [World, Path][] = [];
  for (const [w, before] of front) {
    for (const op of happenings(w)) {
      const path = { op, before }, n = step(w, op, path), k = key(n);
      steps++;
      if (!seen.has(k)) { seen.add(k); if (deep + 1 < DEEPEST) next.push([n, path]); }
    }
    if (Date.now() - t0 > SECONDS * 1000) throw new Error(`incomplete at depth ${deep}`);
  }
  front = next;
  deep++;
}
held("");
