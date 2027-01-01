import type { Fact, Message, Summary } from "../../chat/generated/message_format.ts";
import { words } from "../../site/words.ts";
import { contact, hasContact, withdraws } from "./contact.ts";

export type Line = Pick<Message, "by" | "id" | "text" | "n">;
type Kind = Summary["kind"];
const paths = {
  owner: [2, 3, 4, 5, 6, 7, 8],
  hiring: [9, 10, 11],
  "app-user": [12, 13, 14],
  other: [15, 16],
} as const;
const finish = [17, 18, 19, 20] as const;
type Step = 1 | (typeof paths)[Kind][number] | (typeof finish)[number];
export type Memory = {
  kind: Kind;
  step: Step;
  // Keep message ids, not a second copy of the answers. A null also marks an answer under correction.
  answers: Partial<Record<Exclude<Step, 20>, string | null>>;
  editing?: boolean;
  person?: boolean;
  resume?: Step;
  confirmed?: boolean;
  lastJoined?: string;
};
export type Answer = { text: string; state: Memory };
export const opening = words("contact.messages.greeting");
export const question = (step: Step) => (step === 1 ? opening : words(`contact.messages.q${step}`));

export function fresh(): Memory {
  return { kind: "other", step: 1, answers: {} };
}

function path(text: string): Kind {
  if (/^help with work\b/i.test(text)) return "owner";
  if (/\b(?:hiring|recruit(?:er|ing)?|job offer|open position|role|contract work)\b/i.test(text))
    return "hiring";
  if (
    /\b(?:carthas app|lesswrong reader|(?:installed|downloaded) (?:the )?app|app (?:crash\w*|fails?|won[’']t|doesn[’']t))\b/i.test(
      text,
    )
  )
    return "app-user";
  if (
    /\b(?:work|team|workflow|business|orders?|software|paperwork|warehouse|plumbers?|custom app|readers?)\b/i.test(
      text,
    )
  )
    return "owner";
  return "other";
}

function selection(lines: Line[], state?: Memory) {
  const visitors = new Map(lines.filter((m) => m.by === "visitor").map((m) => [m.id, m]));
  return Object.entries(state?.answers ?? {}).map(([number, id]) => ({
    number: Number(number) as Exclude<Step, 20>,
    line: id ? visitors.get(id) : undefined,
  }));
}

// The phone protocol has a short, fixed set of labels. Keep the exact question
// topic alongside the visitor's words even when two questions share a label.
const labels: Partial<Record<Step, Fact["label"]>> = {
  3: "today",
  4: "problem",
  5: "people",
  6: "devices",
  7: "timeline",
  8: "budget",
  9: "role",
  10: "question",
  11: "timeline",
  12: "app",
  13: "devices",
  14: "problem",
};

export function answerRows(lines: Line[], state?: Memory): Fact[] {
  return selection(lines, state).flatMap(({ number, line }) => {
    if (number >= 18 || !line) return [];
    const topic = words(`contact.messages.topic${number}`);
    // Indent continuation lines so a visitor cannot add an apparent reply field.
    const fact = line.text.trim().replace(/\r\n|[\r\n\u2028\u2029]/gu, "\n  ");
    return [
      {
        label: labels[number] ?? "other",
        value: words("mail.summary.fact", { label: topic, fact }),
        message_id: line.id,
      },
    ];
  });
}

export function identity(lines: Line[], state?: Memory) {
  const answers = selection(lines, state);
  const value = (n: Step) => answers.find((a) => a.number === n)?.line?.text.trim();
  const name = value(18)?.replace(/\s+/gu, " ");
  return { ...(name && { name }), ...contact(value(19) ?? "") };
}

function recap(lines: Line[], state: Memory) {
  const rows = selection(lines, state).map(({ number, line }, i) => ({
    label: `${i + 1}. ${words(`contact.messages.topic${number}`)}: `,
    text: line?.text.trim().replace(/\s+/gu, " ") || words("contact.messages.skipped"),
  }));
  const start = words("contact.messages.recap");
  const end = `${question(20)} ${words("contact.messages.change")}`;
  // Leave room in the 4,000-unit frame for a withdrawal or other fixed notice.
  const clip =
    rows.reduce((n, r) => n + r.label.length + r.text.length + 1, start.length + end.length + 2) > 3850;
  return [
    start,
    ...rows.map(
      ({ label, text }) =>
        label + (clip && text.length > 300 ? text.slice(0, 299).replace(/[\uD800-\uDBFF]$/, "") + "…" : text),
    ),
    ...(clip ? [words("contact.messages.shortened")] : []),
    end,
  ].join("\n");
}

export const removed = words("contact.messages.withdrawn");
const person =
  /^(?:person|human|(?:can i |i want to |let me )?(?:speak|talk) (?:with|to) (?:a |an )?(?:person|human))(?: please)?[.!?]?$/i;
const change = /^change\s+(\d{1,2})$/i;
const closing = (state: Memory) =>
  words(state.answers[19] ? "contact.messages.thanks" : "contact.messages.thanks-no-address");
export function unchanged(state: Memory | undefined, text: string) {
  const message = text.trim();
  if (!state?.confirmed || person.test(message) || change.test(message) || withdraws(message)) return;
  return words("contact.messages.confirmed");
}

// Confirmation takes a whole message: an email or “yes, but …” cannot also be agreement.
export function answer(lines: Line[], prior?: Memory): Answer {
  const state: Memory = prior ? { ...prior, answers: { ...prior.answers } } : fresh();
  const latest = lines.filter((line) => line.by === "visitor").at(-1)!;
  const text = latest.text.trim();
  const step = state.step;
  const stop = withdraws(text);
  const skip = stop || /^skip[.!]?$/i.test(text);
  const prompt = (note?: string) => {
    const next = state.step === 20 ? recap(lines, state) : question(state.step);
    return { state, text: note ? `${note}\n${next}` : next };
  };
  if (!text || state.lastJoined === latest.id) return prompt();
  const same = unchanged(state, text);
  if (same) return { state, text: same };
  delete state.confirmed;
  if (stop) {
    state.answers[19] = null;
    if (step !== 19) return prompt(removed);
  }
  if (person.test(text)) {
    state.person = true;
    if (step !== 19 && !state.answers[19]) {
      state.resume = step;
      state.step = 19;
    }
    return prompt(words("contact.messages.ask-person"));
  }
  if (step === 20) {
    const target = selection(lines, state)[Number(change.exec(text)?.[1]) - 1];
    if (target) {
      state.step = target.number;
      state.editing = true;
      state.answers[state.step] = null;
      return prompt();
    }
    if (!/^yes[.!]?$/i.test(text) || prior?.confirmed || lines.at(-2)?.by !== "ai-agent") return prompt();
    state.confirmed = true;
    return { state, text: closing(state) };
  }
  if (
    step === 18 &&
    !skip &&
    (!text || text.length > 120 || /[\p{C}\p{Zl}\p{Zp}]/u.test(text) || hasContact(text))
  )
    return prompt(words("contact.messages.name-only"));
  if (step === 19 && !skip && !contact(text)) return prompt(words("contact.messages.reply-only"));
  if (step === 1) {
    const kind = skip ? "other" : path(text);
    if (state.editing && kind !== state.kind) {
      state.answers = {};
      delete state.editing;
    }
    state.kind = kind;
  }
  state.answers[step] = skip ? null : latest.id;
  if (state.resume) {
    state.step = state.resume;
    delete state.resume;
  } else if (state.editing) {
    delete state.editing;
    state.step = 20;
  } else {
    const route: Step[] = [1, ...paths[state.kind], ...finish];
    state.step = route[route.indexOf(step) + 1];
    if (state.step === 19 && Object.hasOwn(state.answers, 19)) state.step = 20;
  }
  if (stop) return prompt(removed);
  if (state.step === 9 && step === 1) return prompt(words("contact.messages.hiring"));
  if (/\b(?:price|cost|quote|promise|guarantee|how much|when will)\b/i.test(text))
    return prompt(words("contact.messages.price"));
  return prompt();
}
