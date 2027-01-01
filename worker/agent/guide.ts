import type { Message, Summary } from "../../chat/generated/message_format.ts";
import { words } from "../../site/words.ts";
import { contact, withdraws } from "./contact.ts";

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
  // Only message ids are private state. A null is an explicit skip, distinct from a question not asked.
  answers: Partial<Record<Step, string | null>>;
  editing?: boolean;
  person?: boolean;
  resume?: Step;
  confirmed?: boolean;
  joined?: string[];
};
export type Answer = { text: string; state: Memory };
export const opening = words("contact.messages.greeting");
export const question = (step: Step) => (step === 1 ? opening : words(`contact.messages.q${step}`));

export function fresh(): Memory {
  return { kind: "other", step: 1, answers: {} };
}

function path(text: string): Kind {
  if (/\b(?:hiring|hire|contract|job|recruiter)\b/i.test(text)) return "hiring";
  if (/^help with work\b/i.test(text)) return "owner";
  if (/\b(?:app|reader|download)\b/i.test(text)) return "app-user";
  if (/\b(?:work|team|workflow|business|orders?|software)\b/i.test(text)) return "owner";
  return "other";
}

function selection(lines: Line[], state?: Memory) {
  const visitors = new Map(lines.filter((m) => m.by === "visitor").map((m) => [m.id, m]));
  return Object.entries(state?.answers ?? {}).map(([number, id]) => ({
    number: Number(number) as Step,
    line: id ? visitors.get(id) : undefined,
  }));
}

// A model sees the answer in its original question context, not the recap, an old
// answer, a control word, an owner message or the optional identity fields.
export function sources(lines: Line[], state?: Memory) {
  const current = new Map(
    selection(lines, state)
      .filter((a) => a.number < 18 && a.line)
      .map((a) => [a.line!.id, a.number]),
  );
  return lines.flatMap((line) => {
    if (line.by !== "visitor") return [];
    const step = current.get(line.id);
    if (state && !step && !state.joined?.includes(line.id)) return [];
    return [{ ...line, question: step ? question(step) : undefined }];
  });
}

export function identity(lines: Line[], state?: Memory) {
  const answers = selection(lines, state);
  const value = (n: Step) => answers.find((a) => a.number === n)?.line?.text.trim();
  const name = value(18);
  return { ...(name && { name }), ...contact(value(19) ?? "") };
}

function recap(lines: Line[], state: Memory) {
  const rows = [words("contact.messages.recap")];
  const answers = selection(lines, state);
  const fits =
    answers.reduce(
      (size, { line }) => size + (line?.text.length ?? words("contact.messages.skipped").length),
      0,
    ) <= 3700;
  let clipped = false;
  for (const { number, line } of answers) {
    // Reserve room for the row numbers, the closing prompts and an optional notice in the 4,000-unit frame.
    let text = line?.text.trim().replace(/\s+/gu, " ") || words("contact.messages.skipped");
    if (!fits && text.length > 320) {
      text = text.slice(0, 319).replace(/[\uD800-\uDBFF]$/, "") + "…";
      clipped = true;
    }
    rows.push(`${number}. ${text}`);
  }
  if (clipped) rows.push(words("contact.messages.shortened"));
  rows.push(`${question(20)} ${words("contact.messages.change")}`);
  return rows.join("\n");
}

// A fixed prompt can only advance the question that was actually shown. Control words take a whole
// message: a name, an email, or “yes, but …” cannot also be agreement with a recap.
export function answer(lines: Line[], prior?: Memory): Answer {
  const state: Memory = prior ? { ...prior, answers: { ...prior.answers } } : fresh();
  const latest = lines.filter((line) => line.by === "visitor").at(-1)!;
  const text = latest.text.trim();
  const step = state.step;
  const skip = /^skip[.!]?$/i.test(text);
  const prompt = (note?: string) => {
    const next = state.step === 20 ? recap(lines, state) : question(state.step);
    return { state, text: note ? `${note}\n${next}` : next };
  };
  delete state.confirmed;
  if (state.answers[19] && withdraws(text)) state.answers[19] = null;
  if (state.joined?.includes(latest.id)) return prompt();
  if (
    /^(?:person|human|(?:can i |i want to |let me )?(?:speak|talk) (?:with|to) (?:a |an )?(?:person|human))(?: please)?[.!?]?$/i.test(
      text,
    )
  ) {
    state.person = true;
    if (step !== 19 && !state.answers[19]) {
      state.resume = step;
      state.step = 19;
    }
    return prompt(words("contact.messages.ask-person"));
  }
  if (step === 20) {
    const target = /^change\s+(\d{1,2})$/i.exec(text)?.[1];
    if (target && Object.hasOwn(state.answers, target)) {
      state.step = Number(target) as Step;
      state.editing = true;
      state.answers[state.step] = null;
      return prompt();
    }
    if (!/^yes[.!]?$/i.test(text) || prior?.confirmed || lines.at(-2)?.by !== "ai-agent") return prompt();
    state.confirmed = true;
    const { email, phone } = identity(lines, state);
    return {
      state,
      text: words(email || phone ? "contact.messages.thanks" : "contact.messages.thanks-no-address"),
    };
  }
  if (step === 18 && !skip && (!text || text.length > 120 || /[\p{C}@]/u.test(text) || contact(text)))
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
  if (state.step === 9 && step === 1) return prompt(words("contact.messages.hiring"));
  if (/\b(?:price|cost|quote|promise|guarantee|how much|when will)\b/i.test(text))
    return prompt(words("contact.messages.price"));
  return prompt();
}
