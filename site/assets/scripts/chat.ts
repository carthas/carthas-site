import {
  decode,
  formatVersion,
  supportsExactNumbers,
  type Message,
  type VisitorEvent,
  type VisitorFrame,
} from "../../../chat/generated/visitor_format.ts";
import {
  current,
  follow,
  outcome,
  requestDeletion,
  retire,
  visit,
  type Outcome,
  type Visit,
} from "./chat-record.ts";
import { ChatView } from "./chat-view.ts";
import { wait } from "./generated/tokens.ts";

const retries = [wait.retry, wait.retrySecond, wait.retryThird, wait.retryFourth];
const offlineRetries = [wait.againFirst, wait.againSecond];

class Chat {
  private view = new ChatView(
    (text) => this.send(text),
    () => this.erase(),
    () => {
      if (!this.record?.call) this.stop();
    },
  );
  private record?: Visit;
  private socket?: WebSocket;
  private suspended = false;
  private connected = false;
  private welcomed = false;
  private ready = false;
  private deleting = false;
  private history?: string;
  private cursor = 0;
  private boundary = 0;
  private quietThrough = 0;
  private announceHistory = false;
  private retried = new Set<string>();
  private joined = false;
  private waiting = false;
  private silent = false;
  private missed: VisitorEvent[] = [];
  private queue = new Map<string, Message>();
  private transferred = new Map<string, Message>();
  private written = new Set<string>();
  private answerTimers: number[] = [];
  private answerDeadline?: number;
  private deadline?: number;
  private retry?: number;
  private attempts = 0;
  private lost?: { elapsed: number; since?: number; next: number };

  constructor() {
    follow(
      (record) => {
        if (record.key === this.record?.key) this.pending(record);
      },
      (key, frame) => {
        if (key !== this.record?.key) return;
        const result = outcome(this.record, frame);
        if (result) this.settle(result);
      },
    );
    document.addEventListener("visibilitychange", () => this.visible());
    window.addEventListener("pagehide", () => {
      this.suspended = true;
      // Only a normal last-tab close ends the conversation and emails the current answers.
      this.stop(1000);
    });
    window.addEventListener("pageshow", (event) => {
      if (!event.persisted) return;
      this.suspended = false;
      if (!this.record || (this.view.entered && !this.record.call)) return;
      if (this.check()) {
        if (this.record.call && !this.view.offline) this.view.fallback(this.view.draft);
        this.connect();
        this.limit(this.record.call ? wait.delete : wait.connect);
      }
    });
    void this.start("start");
  }

  private async start(reason: "start" | "deleted", move = false) {
    try {
      if (!supportsExactNumbers || !navigator.locks) return this.form(false);
      this.record = await visit();
      if (this.suspended || this.view.entered) return;
      if (this.record.call) {
        this.pending(this.record);
      } else {
        this.view.greeting();
        this.view.open(reason, this.view.draft, move);
        this.limit(wait.connect);
      }
      this.connect();
    } catch {
      this.form(false);
    }
  }

  private check() {
    try {
      const record = current();
      if (record && record.key === this.record?.key) {
        if (record.call) this.pending(record);
        if (record.call === this.record.call) return true;
      }
    } catch {
      // Without a durable record the other tab's pending deletion cannot be ruled out.
    }
    this.form(false);
    return false;
  }

  private limit(delay: number) {
    clearTimeout(this.deadline);
    this.deadline = window.setTimeout(() => this.form(), delay);
  }

  private disconnect(code?: number) {
    this.ready = this.welcomed = false;
    const old = this.socket;
    this.socket = undefined;
    old?.close(code);
  }

  private stop(code?: number) {
    this.disconnect(code);
    this.stopWriting();
    this.lost = undefined;
    clearTimeout(this.deadline);
    clearTimeout(this.retry);
  }

  private connect() {
    if (this.suspended || !this.record || !this.check()) return;
    this.disconnect();
    const url = new URL("/api/chat", location.href);
    url.protocol = location.protocol === "https:" ? "wss:" : "ws:";
    const socket = (this.socket = new WebSocket(url));
    socket.onopen = () => {
      if (this.socket !== socket || !this.check()) return;
      this.write({
        kind: "hello",
        v: formatVersion,
        key: this.record!.key,
        after: this.cursor,
        history: this.history,
      });
      if (this.record!.call) this.write({ kind: "delete", call: this.record!.call });
    };
    socket.onmessage = (event) => {
      if (this.socket !== socket || typeof event.data !== "string") return;
      const result = decode(event.data, "service-to-visitor");
      if (result.verdict === "bad") this.form();
      if (result.verdict === "ok") this.receive(result.frame, result.cursor);
    };
    socket.onclose = () => {
      if (this.socket !== socket) return;
      this.disconnect();
      if (!this.connected || this.lost || this.view.offline || this.record?.call) return;
      this.lost = { elapsed: 0, next: 0 };
      this.visible();
    };
  }

  private write(frame: VisitorFrame) {
    if (this.socket?.readyState !== WebSocket.OPEN) return;
    // Without an echo, a written message may still have been accepted.
    if (frame.kind === "say") this.written.add(frame.id);
    this.socket.send(JSON.stringify(frame));
  }

  private visible() {
    const loss = this.lost;
    if (!loss) return;
    clearTimeout(this.retry);
    const now = performance.now();
    if (loss.since !== undefined) loss.elapsed += now - loss.since;
    loss.since = document.hidden ? undefined : now;
    if (document.hidden) return;
    if (loss.elapsed >= wait.lost) return this.form();
    if (loss.elapsed >= retries[loss.next]) {
      loss.next++;
      this.connect();
    }
    this.retry = window.setTimeout(() => this.visible(), (retries[loss.next] ?? wait.lost) - loss.elapsed);
  }

  private unsent() {
    return [...Array.from(this.transferred.values(), (item) => item.text), this.view.draft]
      .filter(Boolean)
      .join("\n");
  }

  private form(retry = true) {
    this.stop();
    if (!this.view.offline || this.view.starting) {
      for (const [id, item] of this.queue) this.transferred.set(id, item);
      this.queue.clear();
      this.view.withdrawQueued();
      this.view.fallback(this.unsent());
    }
    if (!retry || (this.view.entered && !this.record?.call) || this.suspended) return;
    this.retry = window.setTimeout(() => {
      this.limit(this.record?.call ? wait.delete : wait.connect);
      this.connect();
    }, offlineRetries[this.attempts++] ?? wait.again);
  }

  private send(text: string) {
    if (this.deleting || !this.check() || this.record?.call) return;
    const message: Message = { by: "visitor", id: crypto.randomUUID(), text, at: Date.now(), n: 0 };
    this.queue.set(message.id, message);
    this.view.append(message, true, true);
    if (this.ready) {
      this.write({ kind: "say", id: message.id, text });
      if (!this.joined) this.awaitAnswer();
    }
  }

  private erase() {
    if (this.deleting || !this.record) return;
    this.deleting = true;
    this.view.waiting();
    const key = this.record.key;
    requestDeletion(key)
      .then((record) => {
        if (this.record?.key !== key) return;
        if (!record) return this.form(false);
        this.pending(record);
      })
      .catch(() => this.form(false));
  }

  private pending(record: Visit) {
    if (this.deleting && this.record?.call) return;
    this.record = record;
    this.deleting = true;
    this.view.waiting();
    this.stopWriting();
    this.limit(wait.delete);
    if (this.welcomed) this.write({ kind: "delete", call: record.call! });
    else if (this.socket?.readyState === WebSocket.OPEN) this.connect();
  }

  private settle(result: Outcome) {
    this.stop();
    // A visitor's deletion request covers their queued messages. The owner's covers only what could have arrived.
    for (const [id, item] of this.queue) this.transferred.set(id, item);
    for (const id of this.transferred.keys()) {
      if (this.deleting || this.written.has(id)) this.transferred.delete(id);
    }
    const kept = this.unsent();
    this.record = undefined;
    this.connected = this.joined = this.waiting = this.silent = this.deleting = false;
    this.history = undefined;
    this.cursor = this.attempts = 0;
    this.queue.clear();
    this.retried.clear();
    this.transferred.clear();
    this.written.clear();
    this.missed = [];
    const fresh = this.view.starting;
    const offline = result === "owner" || (result === "absent" && !fresh);
    const move = this.view.clear(offline ? kept : undefined);
    if (this.view.entered || offline) return;
    void this.start(result === "visitor" ? "deleted" : "start", move);
  }

  private receive(frame: VisitorFrame, cursor?: number) {
    if (!this.record || !this.check()) return;
    if (outcome(this.record, frame)) {
      const { key } = this.record;
      this.disconnect();
      retire(key, frame)
        .then((result) => {
          if (result && this.record?.key === key) this.settle(result);
        })
        .catch(() => this.form());
      return;
    }
    if (this.deleting) {
      if (this.view.starting && frame.kind === "offline") this.view.fallback(this.view.draft);
      return;
    }
    switch (frame.kind) {
      case "refused": {
        const item = this.queue.get(frame.call);
        if (item && frame.why === "too-many" && !this.retried.has(item.id)) {
          this.retried.add(item.id);
          return this.write({ kind: "say", id: item.id, text: item.text });
        }
        return this.form();
      }
      case "offline":
        return this.form();
      case "welcome": {
        if (this.welcomed || frame.v !== formatVersion) return this.form();
        this.welcomed = true;
        const replaced = this.history !== frame.history || this.cursor > frame.last;
        if (replaced && this.history) {
          this.view.clear();
          this.view.greeting();
          this.cursor = 0;
          this.missed = [];
          this.stopWriting();
        }
        this.announceHistory = !this.history && frame.last > 0;
        this.quietThrough = replaced ? frame.last : this.cursor;
        this.boundary = frame.last;
        this.history = frame.history;
        this.joined = frame.answered_by === "answerer";
        this.waiting = frame.waiting;
        if (this.cursor === this.boundary) this.replayed();
        return;
      }
      case "visitor-events": {
        if (
          !this.welcomed ||
          frame.items.some((item) =>
            item.event === "message"
              ? item.message?.n !== item.n || !Number.isFinite(new Date(item.message.at).valueOf())
              : item.message !== undefined,
          )
        )
          return this.form();
        for (const item of frame.items) {
          if (item.n <= this.cursor) continue;
          if (item.message?.by === "visitor") {
            this.queue.delete(item.message.id);
            this.retried.delete(item.message.id);
            this.transferred.delete(item.message.id);
          }
          if (item.n > this.boundary) {
            if (item.event !== "message") this.joined = item.event === "joined";
            else this.waiting = item.message!.by === "visitor";
          }
          if (this.view.offline) this.missed.push(item);
          else this.paint(item);
        }
        this.cursor = Math.max(cursor ?? 0, this.cursor);
        if (!frame.more && this.cursor >= this.boundary) this.replayed();
        return;
      }
      case "writing":
        if (this.ready && !this.joined) this.writing();
        return;
      case "done":
        return;
      default:
        this.form();
    }
  }

  private paint(item: VisitorEvent) {
    const live = item.n > this.quietThrough;
    if (item.event === "message") this.view.append(item.message!, live);
    else this.view.transition(item.event, live);
  }

  private replayed() {
    if (!this.ready) {
      clearTimeout(this.deadline);
      clearTimeout(this.retry);
      this.lost = undefined;
      this.connected = this.ready = true;
      if (this.view.offline && this.silent && this.waiting && !this.joined) return this.form();
      this.attempts = 0;
      if (this.view.offline) {
        this.view.open("back", this.unsent());
        this.transferred.clear();
        for (const item of this.missed) this.paint(item);
        this.missed = [];
        this.silent = false;
      }
      if (this.announceHistory) this.view.earlier();
      for (const { id, text } of this.queue.values()) this.write({ kind: "say", id, text });
    }
    if (this.joined || (!this.waiting && !this.queue.size)) this.stopWriting();
    else if (this.waiting) this.writing();
    else this.awaitAnswer();
  }

  // Count a silent socket against the same total deadline, without pretending the guide is writing.
  private awaitAnswer() {
    this.answerDeadline ??= window.setTimeout(() => {
      this.silent = true;
      this.form();
    }, wait.answer);
  }

  private writing() {
    if (this.answerTimers.length || this.view.offline) return;
    this.view.writing();
    this.answerTimers = [wait.writingSaid, wait.writingSaidAgain].map((delay) =>
      window.setTimeout(() => this.view.sayWriting(), delay),
    );
    this.awaitAnswer();
  }

  private stopWriting() {
    clearTimeout(this.answerDeadline);
    this.answerDeadline = undefined;
    for (const timer of this.answerTimers) clearTimeout(timer);
    this.answerTimers = [];
    this.view.stopWriting();
  }
}

document.addEventListener("DOMContentLoaded", () => {
  if ("prerendering" in document && document.prerendering) {
    document.addEventListener("prerenderingchange", () => new Chat(), { once: true });
  } else new Chat();
});
