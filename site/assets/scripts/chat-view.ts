import type { Message } from "../../../chat/generated/visitor_format.ts";
import { countedFrom, room } from "../../contact.ts";
import { wait } from "./generated/tokens.ts";

const element = (name: string) => document.querySelector<HTMLElement>(`[data-element="contact.${name}"]`)!;
const template = (name: string) =>
  document.querySelector<HTMLTemplateElement>(`template[data-chat="${name}"]`)!;
const line = (name: string) => document.importNode(template(name).content.firstElementChild!, true);
const numbers = new Intl.NumberFormat("en-US");
const time = new Intl.DateTimeFormat("en-US", { hour: "numeric", minute: "2-digit" });
const day = new Intl.DateTimeFormat("en-US", { month: "long", day: "numeric" });

function stamp(at: number) {
  return new Date(at).toDateString() === new Date().toDateString()
    ? time.format(at)
    : `${day.format(at)}, ${time.format(at)}`;
}

export class ChatView {
  private panel = document.querySelector<HTMLElement>(".contact-panel")!;
  private chat = this.panel.querySelector<HTMLElement>(".chat")!;
  private form = this.panel.querySelector("form")!;
  private history = element("messages");
  private list = this.history.querySelector("ol")!;
  private box = element("chat-message") as HTMLTextAreaElement;
  private message = element("message") as HTMLTextAreaElement;
  private log = element("spoken");
  private speech = template("speech").dataset;
  private title = document.title;
  private dots?: Element;
  private countTimer?: number;
  private afterFocus?: number;
  private queued: string[] = [];
  private automatic = false;
  private locked = false;
  private pending = new Map<string, Element>();

  get starting() {
    return this.panel.hasAttribute("data-start");
  }
  get offline() {
    return this.panel.dataset.look === "form";
  }
  get entered() {
    return this.locked;
  }
  get draft() {
    return this.box.value;
  }

  constructor(send: (text: string) => void, erase: () => void, entered: () => void) {
    const hold = (event: Event) => {
      if (
        event.type === "pointerdown" &&
        !(event.target as Element).closest("label, input, textarea, button")
      )
        return;
      if (!this.offline || this.automatic || this.locked) return;
      this.locked = true;
      entered();
    };
    for (const event of ["focusin", "pointerdown", "input", "submit"])
      this.form.addEventListener(event, hold);
    const submit = () => {
      this.box.focus();
      if (!this.box.value.trim() || room(this.box.value) < 0 || this.offline) return;
      send(this.box.value);
    };
    element("chat-send").addEventListener("click", submit);
    this.box.addEventListener("keydown", (event) => {
      if (
        event.key !== "Enter" ||
        event.isComposing ||
        event.shiftKey ||
        matchMedia("(pointer: coarse)").matches
      )
        return;
      event.preventDefault();
      if (!event.repeat) submit();
    });
    this.box.addEventListener("input", () => this.count(true));
    this.chat.addEventListener("click", (event) => {
      const button = (event.target as Element).closest("button");
      if (!button || button.ariaDisabled === "true") return;
      switch (button.dataset.element) {
        case "contact.clear-chat":
          this.question(true);
          break;
        case "contact.clear-keep":
          this.question(false);
          break;
        case "contact.clear-confirm":
          button.focus();
          erase();
          break;
      }
    });
    this.chat.addEventListener("keydown", (event) => {
      if (
        event.key === "Escape" &&
        (event.target as Element).closest(".delete-question[role=group]") &&
        element("clear-keep").ariaDisabled !== "true"
      )
        this.question(false);
    });
    document.addEventListener("visibilitychange", () => {
      if (!document.hidden) document.title = this.title;
      this.flush();
    });
  }

  private question(open: boolean) {
    this.chat.querySelector(".delete-question")!.replaceWith(line(open ? "ask" : "clear"));
    element(open ? "clear-keep" : "clear-chat").focus();
  }

  waiting() {
    for (const button of this.chat.querySelectorAll("button")) button.setAttribute("aria-disabled", "true");
  }

  private count(typed = false) {
    clearTimeout(this.countTimer);
    const left = room(this.box.value);
    this.chat.querySelector(".chat-length")?.remove();
    if (left < 0) this.box.setAttribute("aria-invalid", "true");
    else this.box.removeAttribute("aria-invalid");
    if (!CSS.supports("field-sizing", "content")) {
      this.box.rows = 1;
      const css = getComputedStyle(this.box);
      const height = this.box.scrollHeight - parseFloat(css.paddingTop) - parseFloat(css.paddingBottom);
      this.box.rows = Math.max(1, Math.round(height / parseFloat(css.lineHeight)));
    }
    if (left > countedFrom) return;
    const count = line(`${left < 0 ? "over" : "left"}-${Math.abs(left) === 1 ? 1 : 2}`);
    count.textContent = count.textContent.replace(/\d+/, numbers.format(Math.abs(left)));
    this.box.after(count);
    if (typed) this.countTimer = window.setTimeout(() => this.say(count.textContent), wait.typingRest);
  }

  private flush() {
    if (document.hidden || this.afterFocus !== undefined) return;
    for (const words of this.queued.splice(0)) {
      const said = document.createElement("p");
      said.dataset.chatLine = "";
      said.textContent = words;
      this.log.append(said);
      setTimeout(() => said.remove(), wait.spokenStays);
    }
  }

  private say(words: string) {
    this.queued.push(words);
    this.flush();
  }

  private look(chat: boolean) {
    this.panel.removeAttribute("data-start");
    this.panel.dataset.look = chat ? "chat" : "form";
    this.chat.inert = !chat;
    this.form.inert = chat;
  }

  fallback(text: string) {
    const focus = document.activeElement;
    const leaving = this.chat.contains(focus);
    const writing = focus === this.box || focus === element("chat-send");
    clearTimeout(this.countTimer);
    this.stopWriting();
    this.look(false);
    if (this.entered) return;
    this.message.value = text;
    this.automatic = true;
    if (leaving) (writing ? this.message : element("offline")).focus();
    else this.say(element("offline").textContent);
    this.automatic = false;
  }

  open(reason: "start" | "back" | "deleted", draft: string, move = false) {
    const focus = document.activeElement;
    move ||= this.form.contains(focus);
    this.look(true);
    this.message.value = "";
    this.box.value = draft;
    this.count();
    if (move) {
      this.box.focus();
      clearTimeout(this.afterFocus);
      this.afterFocus = window.setTimeout(() => {
        this.afterFocus = undefined;
        this.flush();
      }, wait.afterFocus);
    }
    if (reason !== "start") this.say(this.speech[reason]!);
  }

  clear(offlineText?: string) {
    const move = !!this.chat.querySelector(".delete-question")?.contains(document.activeElement);
    for (const said of this.log.querySelectorAll("[data-chat-line]")) said.remove();
    this.queued = [];
    clearTimeout(this.afterFocus);
    this.afterFocus = undefined;
    if (offlineText !== undefined) {
      if (this.starting || !this.offline) this.fallback(offlineText);
      // Retire the automatic copy without replaying the offline focus or announcement.
      else if (!this.entered) this.message.value = offlineText;
    }
    this.chat.querySelector(".delete-question")?.remove();
    element("chat-send").removeAttribute("aria-disabled");
    this.stopWriting();
    this.list.replaceChildren();
    this.pending.clear();
    document.title = this.title;
    return move;
  }

  greeting() {
    this.list.prepend(line("greeting"));
  }
  earlier() {
    this.say(this.speech.earlier!);
  }

  // The history frame is column-reverse: zero follows the bottom and earlier positions are negative.
  private insert(item: Element) {
    const distance = this.history.scrollTop;
    const height = this.history.scrollHeight;
    const first = this.pending.values().next().value ?? this.dots;
    if (first) first.before(item);
    else this.list.append(item);
    this.history.scrollTop = distance >= 0 ? 0 : distance + height - this.history.scrollHeight;
  }

  transition(kind: "joined" | "left", live: boolean) {
    if (kind === "joined") element("agent-note").textContent = this.speech.joinable!;
    const item = line(kind);
    this.insert(item);
    if (!live) return;
    if (kind === "joined" && document.hidden) document.title = this.speech.title!;
    this.say(item.textContent);
  }

  append(message: Message, live: boolean, sending = false) {
    const { id, by, text, at } = message;
    const pending = this.pending.get(id);
    const item = pending ?? line(by);
    const clock = item.querySelector("time")!;
    clock.textContent = stamp(at);
    clock.dateTime = new Date(at).toISOString();
    if (pending) {
      this.pending.delete(id);
      return;
    }
    item.querySelector("p")!.textContent = text;
    if (sending) {
      this.box.value = "";
      this.count();
      if (this.dots) this.dots.before(item);
      else this.list.append(item);
      this.pending.set(id, item);
      this.history.scrollTop = 0;
      this.say(this.speech.sent!);
    } else this.insert(item);
    if (by === "visitor") {
      if (!this.chat.querySelector(".delete-question")) this.chat.append(line("clear"));
    } else if (live) {
      const who = item.querySelector("h2")!.firstChild!.textContent!.trim();
      this.say(this.speech.answer!.replace("{who}", () => who).replace("{text}", () => text));
    }
  }

  withdrawQueued() {
    for (const item of this.pending.values()) item.remove();
    this.pending.clear();
  }

  writing() {
    if (this.dots) return;
    this.dots = line("writing");
    this.list.append(this.dots);
  }

  sayWriting() {
    if (this.dots) this.say(this.dots.querySelector(".spoken-line")!.textContent);
  }

  stopWriting() {
    if (!this.dots) return;
    const words = this.dots.querySelector(".spoken-line")!.textContent;
    this.queued = this.queued.filter((text) => text !== words);
    this.dots.remove();
    this.dots = undefined;
  }
}
