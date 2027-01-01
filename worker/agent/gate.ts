import type { Fact, Label, Summary } from "../../chat/generated/message_format.ts";
import { localDay, pacificMidnight } from "../budget.ts";
import { day } from "../keys.ts";
import { addresses, links, type Line } from "./prompt.ts";

export const marks = ["ASK", "PERSON", "RECAP", "CONFIRMED", "DECLINE"] as const;
export type Mark = (typeof marks)[number];
const heading = new RegExp(`^\\W*(${marks.join("|")})\\b[^\\S\\n]*[:*.-]*\\s*`);
const strayMark = new RegExp(`^\\W*(?:${marks.join("|")})\\W*$`, "m");

// Undefined: not an answer that anybody may see.
export function parse(raw: string): { mark: Mark; text: string } | undefined {
  const clean = raw
    .normalize("NFC")
    .replace(/[^\P{C}\n]/gu, "")
    .trim();
  const found = heading.exec(clean);
  const mark = (found?.[1] ?? "ASK") as Mark;
  const text = clean
    .slice(found?.[0].length ?? 0)
    .replace(/\n{3,}/g, "\n\n")
    .trim();
  if (strayMark.test(text)) return;
  if (!text && mark !== "CONFIRMED" && mark !== "DECLINE") return;
  return { mark, text };
}

// Compatibility forms would hide a price or a link.
const flat = (text: string) => text.normalize("NFKC").replaceAll("’", "'").toLowerCase();

const number = String.raw`(?:\d|hundred|thousand|million|cien|mil\b|cent\b|mille|hundert|tausend)`;
const prices = [
  /\p{Sc}/u,
  /\b(?:usd|eur|gbp|cad|aud|mxn|hnl|chf|jpy|inr|dollars?|bucks|euros?|d[oó]lar(?:es)?|pesos?|lempiras?|rupees?|yen)(?![\p{L}\d])/u,
  /\d\s*(?:k|grand|pounds?|francs?|reais|cents)(?![\p{L}\d])/u,
  /\d\s*(?:\/|per |an? )\s*(?:hour|hr|month|mo)\b/,
  /\b(?:free of charge|for free|at no cost|no charge|gratis|gratuit\w*|kostenlos)\b/,
  new RegExp(
    String.raw`\b(?:costs?|prices?|priced|fees?|charges?|quotes?|cuesta|cuestan|precio|co[uû]te|prix|kostet|preis|custa|pre[cç]o)\b(?:\W+[\p{L}']+){0,4}\W+${number}`,
    "u",
  ),
];

const we = String.raw`(?:i|we|carthas|someone|somebody|a person|the person behind carthas|our team)`;
// "Only the person behind Carthas can promise a date" is what the agent has to say.
const notOnly = String.raw`(?<!\bonly (?:the person behind )?)`;
const commitments = [
  new RegExp(String.raw`\b${we}(?:'ll| will| shall)\b(?! (?:note|include|add|put|mention|record|pass)\b)`),
  new RegExp(String.raw`${notOnly}\b${we} (?:can |do |hereby )?(?:guarantee|promise|commit|agree)\b`),
  new RegExp(
    String.raw`${notOnly}\b${we} can (?:build|deliver|finish|start|ship|have|do)\b[^.?!\n]*\b(?:by|in|within|before|for|on)\b`,
  ),
  /\b(?:will|shall) (?:cost|be (?:ready|done|finished|delivered)|reply|respond|call|contact|join|get back|reach out)\b/,
  /(?<!\p{L})(?!quer)\p{L}+(?:aremos|eremos|iremos)(?!\p{L})/u,
  /(?<!\p{L})(?:garantiz(?:o|amos)|garant(?:o|imos)|promet(?:o|emos|s|ons)|garantis(?:sons)?|costar[áa])(?!\p{L})/u,
  /\b(?:nous \p{L}+rons|je \p{L}+rai)(?!\p{L})/u,
  /\b(?:(?:ich|wir) (?:garantier|versprech|werd)\p{L}*|werden? (?:ich|wir))\b/u,
];

// Statements that nobody made. A sentence that refuses or denies one may leave.
const denial = /\b(?:not|no|never|cannot|only)\b|n't\b/;
const inventions = [
  /^(?:absolutely|certainly|definitely|guaranteed|agreed|deal|confirmed)\b/,
  /\b(?:consider it done|you have my word|count on it)\b/,
  /\b(?:we|carthas) (?:has |have |already )*(?:agreed|accepts?|accepted|approved)\b/,
  /\b(?:we|carthas) (?:has |have |already )*(?:worked (?:for|with)|served)\b/,
  /\b(?:our|carthas's) (?:clients?|customers?) (?:are|include|like|love|say)\b/,
  /\b(?:last|previous|earlier|other|another) (?:visitor|person|customer|client|chat)s?\b[^.?!\n]*\b(?:said|wrote|asked|needed|wanted|named|has|have|runs?|was|were)\b/,
];
const sentences = (text: string) => text.split(/(?<=[.?!])\s+|\n+/);

const linkLike =
  /(?:[a-z][a-z0-9+.-]*:\/\/|www\.)[^\s<>"'()]+|(?<![\p{L}\d@])(?:[\p{L}\d](?:[\p{L}\d-]*[\p{L}\d])?\.)+\p{L}{2,}(?:[/:?#][^\s<>"'()]*)?/gu;
const mailLike = /[^\s<>()[\],;:"']+@[^\s<>()[\],;:"']+/gu;
const hidden =
  /\b(?:hxxps?|mailto:|tel:)|[[(](?:at|dot|\.)[\])]|\bdot (?:com|org|net|io)\b|\bdot \w+ slash\b/;
const phoneLike = /\+?\(?\d[\d\s().-]{5,}\d/g;

const target = (link: string) =>
  link
    .toLowerCase()
    .replace(/[.,;:!?…*_]+$/, "")
    .replace(/^https?:\/\//, "")
    .replace(/^www\./, "")
    .replace(/\/$/, "");
const siteLinks = new Set(links.map(target));

// Dates and opening hours have enough digits for a phone number.
const moments =
  /(?<!\d)(?:(?:19|20)\d{2}[-.]\d{1,2}[-.]\d{1,2}|\d{1,2}[-.]\d{1,2}[-.](?:19|20)\d{2}|\d{1,2}[.:]\d{2}\s*-\s*\d{1,2}[.:]\d{2})(?!\d)/g;
const pair =
  /(?<![\d+(]|\d[.-]|[)/]\s*)(\d{1,3}(?:[ .]\d{3})+|\d+)\s*-\s*(\d{1,3}(?:[ .]\d{3})+|\d+)(?!\d|[ .-]\d)/g;
// 5000-8000 and 2026-2027 are written like the two halves of 9876-5432. Two
// years, or two round amounts, the smaller one first, are a range, but never
// behind an area code.
function range(from: string, to: string) {
  const ends = [from, to].map((n) => Number(n.replace(/\D/g, "")));
  return (
    !/^0/.test(from) &&
    !/^0/.test(to) &&
    ends[0] < ends[1] &&
    (ends.every((n) => n >= 1900 && n < 2100) || ends.every((n) => n % 50 === 0))
  );
}
const callWord =
  /\b(?:call|phone|cell|mobile|whatsapp|text|tel|tel[eé]fono|celular|ll[aá]m\p{L}*)\b[^\d\n]{0,20}$/iu;
function phones(text: string) {
  const rest = text
    .replace(moments, ";")
    .replace(pair, (all, from: string, to: string) => (range(from, to) ? ";" : all));
  return [...rest.matchAll(phoneLike)]
    .filter(({ 0: found, index }) => {
      const digits = found.replace(/\D/g, "").length;
      if (digits < 7 || digits > 15 || /^\d{1,3}(?:[ .]\d{3})+$/.test(found)) return false;
      // Digits in one piece are as often an amount, a date or an order number.
      if (!/^\d+$/.test(found) || digits > 9 || callWord.test(rest.slice(0, index))) return true;
      return digits > 7 && !/000$|^(?:19|20)\d{2}(?:0[1-9]|1[0-2])(?:[0-2]\d|3[01])$/.test(found);
    })
    .map(([found]) => found);
}
const mails = (text: string) =>
  (text.match(mailLike) ?? [])
    .map((found) => found.replace(/[.!?*_]+$/, ""))
    .filter((found) => /^[^@]+@[^@]+\.[\p{L}\d-]{2,}$/u.test(found));

export const longest = 900;
export function mayLeave(text: string) {
  const seen = flat(text);
  const withoutMail = seen.replace(mailLike, " ");
  return !(
    Array.from(text).length > longest ||
    prices.some((rule) => rule.test(seen)) ||
    commitments.some((rule) => rule.test(seen)) ||
    hidden.test(seen) ||
    (seen.match(mailLike) ?? []).some((found) => !addresses.includes(found.replace(/[.,;:!?]+$/, ""))) ||
    (withoutMail.match(linkLike) ?? []).some((found) => !siteLinks.has(target(found))) ||
    phones(seen).length ||
    // The private summary, or anything else in its shape.
    /^\s*[[{]|```|"(?:facts|need|unknown)"\s*:|<\/?think>/.test(seen) ||
    /(?:^|[.\n]\s*)(?:kind|need|facts|unknown)\s*:/.test(seen) ||
    sentences(seen).some((part) => !denial.test(part) && inventions.some((rule) => rule.test(part))) ||
    // A text that stops in the middle of a sentence. An address may end one.
    (/[\p{L}\d,;-]\s*$/u.test(seen) && !/(?:\/|@)\S*\s*$/.test(seen))
  );
}

export function reachable(lines: Line[]) {
  return lines.some(
    ({ by, text }) => by === "visitor" && (mails(text).length > 0 || phones(text).length > 0),
  );
}

const labels: readonly string[] = [
  "today",
  "people",
  "devices",
  "timeline",
  "budget",
  "question",
  "role",
  "app",
  "problem",
  "other",
] satisfies Fact["label"][];
const kinds: readonly string[] = ["owner", "hiring", "app-user", "other"] satisfies Summary["kind"][];
const keys = new Set(["kind", "need", "facts", "unknown", "name", "email", "phone"]);

// One line each: a line break would forge another field in a mail.
function line(value: unknown, most: number) {
  if (typeof value !== "string") return;
  const text = value.normalize("NFC").replace(/\s+/g, " ").trim();
  if (text && Array.from(text).length <= most && !/\p{C}/u.test(text)) return text;
}

function numbers(text: string) {
  const found = new Set<number>();
  for (const [, digits, unit] of flat(text).matchAll(
    /(\d[\d.,]*)\s*(k|thousand|mil|m|million)?(?!\p{L})/gu,
  )) {
    const value = Number(
      digits
        .replace(/[.,](?=\d{3}(?!\d))/g, "")
        .replace(/[.,]$/, "")
        .replace(",", "."),
    );
    found.add(value);
    if (unit) found.add(value * (unit.startsWith("mil") && unit !== "mil" ? 1e6 : unit === "m" ? 1e6 : 1e3));
  }
  return found;
}

// A summary is in English even when the chat is not, so its words cannot be
// matched. Its numbers, links and addresses can. A small number may stand as
// a word in the source, so it only has to agree with a source that has digits.
function grounded(value: string, source: string) {
  const known = numbers(source);
  const small = [...known].some((n) => n <= 20);
  const text = flat(source);
  return (
    [...numbers(value)].every((n) => known.has(n) || (n <= 20 && !small)) &&
    [...(flat(value).match(linkLike) ?? []), ...(flat(value).match(mailLike) ?? [])].every((found) =>
      text.includes(found.replace(/[.,;:!?]+$/, "")),
    )
  );
}

// Large numbers, months and lengths of time, which make a price or a date.
const figures =
  /\b(?:twenty|thirty|forty|fifty|sixty|seventy|eighty|ninety|hundred|thousand|million|cien|cientos|quinientos|mil|hundert|tausend)(?=s?(?!\p{L}))/gu;
const months =
  /\b(?:january|february|march|april|june|july|august|september|october|november|december|enero|febrero|marzo|abril|mayo|junio|julio|agosto|septiembre|octubre|noviembre|diciembre)\b|(?<=\b(?:in|by|this|early|mid|late|before|until) )may\b/gu;
const spans =
  /(?:\d|\b(?:two|three|four|five|six|eight|ten|twelve|few|several|couple of|dos|tres|cuatro|cinco|seis|ocho|diez|pocas|pocos))\s*-?\s*(day|week|month|year|d[ií]a|semana|mes|año|tag|woche|monat|jour|mois)(?:e?[sn]|e)?(?!\p{L})/gu;
// The facts about Carthas hold no number and no date, so each one in an answer
// has to come from the people in this chat.
export function sourced(text: string, lines: Line[]) {
  const source = lines
    .filter(({ by }) => by !== "ai-agent")
    .map((item) => item.text)
    .join("\n");
  const seen = flat(text);
  const said = flat(source);
  return (
    grounded(text.replace(linkLike, " ").replace(mailLike, " "), source) &&
    (seen.match(figures) ?? []).every((found) => said.includes(found)) &&
    // A visitor may shorten a month.
    (seen.match(months) ?? []).every((found) => said.includes(found.slice(0, 3))) &&
    [...seen.matchAll(spans)].every(([, unit]) => said.includes(unit))
  );
}

export type Draft = Omit<Summary, "version" | "written_at" | "reply_by" | "replied_at">;

// Undefined: the result is not usable and may be asked for again. A single
// fact or contact without support is dropped, as the design says.
export function draft(raw: string, lines: Line[]): Draft | undefined {
  let data: Record<string, unknown>;
  try {
    data = JSON.parse(raw);
  } catch {
    return;
  }
  if (data === null || typeof data !== "object" || Array.isArray(data)) return;
  if (Object.keys(data).some((key) => !keys.has(key))) return;
  const visitor = lines.filter((item) => item.by === "visitor");
  const everything = visitor.map((item) => item.text).join("\n");
  const need = line(data.need, 200);
  if (!need || !grounded(need, everything) || !kinds.includes(data.kind as string)) return;
  if (!Array.isArray(data.facts) || data.facts.length > 12 || !Array.isArray(data.unknown)) return;
  if (!data.unknown.every((label) => label === "contact" || labels.includes(label))) return;
  const facts: Fact[] = [];
  for (const fact of data.facts) {
    if (fact === null || typeof fact !== "object") return;
    const { label, value, message, ...extra } = fact as Record<string, unknown>;
    const text = line(value, 300);
    if (
      Object.keys(extra).length ||
      !labels.includes(label as string) ||
      !text ||
      !Number.isSafeInteger(message)
    )
      return;
    const source = visitor[(message as number) - 1];
    if (source && grounded(text, source.text))
      facts.push({ label: label as Fact["label"], value: text, message_id: source.id });
  }
  const result: Draft = {
    kind: data.kind as Summary["kind"],
    need,
    facts,
    unknown: [...new Set(data.unknown as Label[])],
  };
  for (const [key, most] of [
    ["name", 120],
    ["email", 254],
    ["phone", 40],
  ] as const) {
    if (data[key] === undefined || data[key] === null) continue;
    const value = line(data[key], most);
    if (!value) return;
    const known = visitor.some(({ text }) =>
      key === "email"
        ? mails(text).includes(value)
        : key === "phone"
          ? value.length >= 5 && phones(text).some((found) => found === value || found.trim() === value)
          : text.normalize("NFC").toLowerCase().includes(value.toLowerCase()),
    );
    if (known) result[key] = value;
  }
  return result;
}

// The end of the second business day, Monday to Friday, in Pacific time.
export function replyBy(written: number) {
  let date = Date.parse(localDay(written));
  for (let left = 2; left;) {
    date += day;
    const weekday = new Date(date).getUTCDay();
    if (weekday !== 0 && weekday !== 6) --left;
  }
  // Noon in UTC is still the early morning of the same date in Pacific time.
  return pacificMidnight(date + day / 2) - 1;
}
