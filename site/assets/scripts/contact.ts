import { mark, problems, room, sentPage, type Field, type Problem, type Typed } from "../../contact.ts";
import { wait } from "./generated/tokens.ts";

const counts = new Intl.NumberFormat("en-US");
// A line in the page has its own words and number, and the script changes only the number.
function line(id: Problem | "sending", over = 0) {
  const only = id === "message-long" ? `[data-count=${over === 1 ? "one" : "other"}]` : "";
  const drawn = document.querySelector<HTMLTemplateElement>(`template[data-line=${id}]${only}`)!.content.firstElementChild!;
  const made = document.importNode(drawn, true);
  if (over) made.textContent = made.textContent.replace(/\d+/, counts.format(over));
  return made;
}

function start() {
  const form = document.querySelector<HTMLFormElement>(".contact-panel form")!;
  const send = form.querySelector<HTMLButtonElement>("[type=submit]")!;
  const spoken = document.querySelector("[role=log]")!;
  const controls = (["name", "email", "message"] as const).map(field => {
    const control = form.elements.namedItem(field) as HTMLInputElement | HTMLTextAreaElement;
    // Cache both hints even if chat is waiting for prerender activation or its script never loads.
    if (field === "message" && form.querySelector('[id="contact.offline"]')) {
      control.setAttribute("aria-describedby", "contact.offline contact.prompts");
    }
    return { field, control, hints: control.getAttribute("aria-describedby") ?? "" };
  });
  // The browser's own bubble leaves by itself, so the page's lines take its place.
  form.noValidate = true;
  let sending = false, failure: Element | undefined, sent = "", id = "";

  // Chrome and Safari skip a live line that changes while the page is out of sight.
  function say(text: string | null) {
    const said = document.createElement("p");
    said.textContent = text;
    const add = () => {
      spoken.append(said);
      setTimeout(() => said.remove(), wait.spokenStays);
    };
    if (document.hidden) document.addEventListener("visibilitychange", add, { once: true });
    else add();
  }

  function show(found: readonly Problem[], typed: Typed) {
    const wrong = new Map(found.map(problem => [problem.split("-")[0] as Field, problem]));
    for (const { field, control, hints } of controls) {
      form.querySelector(`[id="contact.${field}-problem"]`)?.remove();
      const problem = wrong.get(field);
      const added = problem && line(problem, problem === "message-long" ? -room(typed.message) : 0);
      if (added) control.before(added);
      if (added) control.setAttribute("aria-invalid", "true");
      else control.removeAttribute("aria-invalid");
      const about = [added?.id, hints].filter(Boolean).join(" ");
      if (about) control.setAttribute("aria-describedby", about);
      else control.removeAttribute("aria-describedby");
    }
    controls.find(({ field }) => wrong.has(field))?.control.focus();
  }

  async function post(typed: Typed) {
    // The same words keep their id, so a retry after a lost answer cannot arrive twice.
    const words = JSON.stringify(typed);
    if (words !== sent) [sent, id] = [words, crypto.randomUUID()];
    const stop = new AbortController();
    setTimeout(() => stop.abort(), wait.send);
    const response = await fetch(form.action, {
      method: "POST", body: new FormData(form), headers: { [mark]: id }, signal: stop.signal,
    });
    // A page of the host or of a network's sign-in can also answer, even with success.
    return response.status === 204 && response.headers.get(mark) === id;
  }

  form.addEventListener("submit", async event => {
    event.preventDefault();
    if (sending) return;
    const typed = Object.fromEntries(controls.map(({ field, control }) => [field, control.value])) as Typed;
    const found = problems(typed);
    failure?.remove();
    show(found, typed);
    if (found.length) return;
    // Safari leaves the focus behind when a button is pressed.
    send.focus();
    sending = true;
    send.setAttribute("aria-disabled", "true");
    const accepted = await post(typed).catch(() => false);
    sending = false;
    send.removeAttribute("aria-disabled");
    if (accepted) {
      sent = "";
      location.assign(sentPage);
      return;
    }
    failure = line("sending");
    send.after(failure);
    say(failure.textContent);
  });
}

// The script stands in the head, where the page's policy expects it, before the form exists.
document.addEventListener("DOMContentLoaded", start);
