import type { Fact, Label, Summary } from "../../chat/generated/message_format.ts";
import { localDay, pacificMidnight } from "../budget.ts";
import { day } from "../keys.ts";
import { hasContact } from "./contact.ts";
import type { Line } from "./guide.ts";

const flat = (text: string) =>
  text
    .normalize("NFKC")
    .replaceAll("’", "'")
    .toLowerCase()
    .replace(/\s+/g, (run) => (run.includes("\n") ? "\n" : " "));

const linkLike =
  /(?:[a-z][a-z0-9+.-]*:\/\/|www\.)[^\s<>"'()]+|(?<![\p{L}\d@])(?:[\p{L}\d](?:[\p{L}\d-]*[\p{L}\d])?\.)+\p{L}{2,}(?:[/:?#][^\s<>"'()]*)?/gu;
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
const keys = new Set(["need", "facts", "unknown"]);
// One line each: a line break would forge another field in a mail.
function line(value: unknown, most: number) {
  if (typeof value !== "string") return;
  const text = value.normalize("NFC").replace(/\s+/g, " ").trim();
  if (text && Array.from(text).length <= most && !/\p{C}/u.test(text)) return text;
}

const spoken = new Map(
  Object.entries({
    0.5: "half medio media halbes halber halben demi",
    1: "one un una ein eine einen einem einer une",
    2: "two dos zwei deux",
    3: "three tres drei trois",
    4: "four cuatro vier quatre",
    5: "five cinco fünf cinq",
    6: "six seis sechs",
    7: "seven siete sieben sept",
    8: "eight ocho acht huit",
    9: "nine nueve neun neuf",
    10: "ten diez zehn dix",
    11: "eleven elf onze",
    12: "twelve doce zwölf douze",
    13: "thirteen trece",
    14: "fourteen catorce",
    15: "fifteen quince",
    16: "sixteen",
    17: "seventeen",
    18: "eighteen",
    19: "nineteen",
    20: "twenty veinte zwanzig vingt",
    30: "thirty treinta dreißig trente",
    40: "forty cuarenta vierzig",
    50: "fifty cincuenta fünfzig",
    60: "sixty sesenta sechzig",
    70: "seventy setenta siebzig",
    80: "eighty ochenta achtzig",
    90: "ninety noventa neunzig",
    100: "hundred hundreds cien ciento cientos hundert",
    500: "quinientos",
    1000: "thousand thousands mil tausend mille",
    1000000: "million millions",
  }).flatMap(([value, names]) => names.split(" ").map((name) => [name, Number(value)] as const)),
);
const word = `(?:${[...spoken.keys()].join("|")})(?!\\p{L})`;
// Not behind digits: in "5 thousand" the word is the unit of the 5.
const named = new RegExp(
  `(?<![\\p{L}\\d]|\\d\\s+)${word}(?:(?:[\\s-]+|(?<=hundred|thousand) and |(?<=nta) y )${word})*`,
  "gu",
);
// Writes each number that stands in words, from the least one on, in digits.
function inDigits(text: string, least: number) {
  return text.replace(named, (all) => {
    const found: number[] = [];
    let sum = 0;
    let part = 0;
    // What may still follow in the same number: a smaller thousand, a smaller rest.
    let scale = Infinity;
    let rest = Infinity;
    for (const value of all.split(/[\s-]+/).map((each) => spoken.get(each))) {
      if (value === undefined) continue;
      const times = value >= 1000 ? value < scale : value === 100 && part > 0 && part < 100;
      if (!times && value >= rest) {
        found.push(sum + part);
        sum = part = 0;
        scale = Infinity;
      }
      if (value >= 1000) {
        sum += (part || 1) * value;
        part = 0;
        scale = value;
      } else part = times ? part * value : part + value;
      rest = value >= 100 ? value : value >= 20 ? 10 : 0;
    }
    found.push(sum + part);
    return found.some((value) => value >= least) ? found.join(" ") : all;
  });
}

const scales: Record<string, number> = {
  hundred: 100,
  k: 1e3,
  thousand: 1e3,
  mil: 1e3,
  m: 1e6,
  million: 1e6,
};
// In a source, "5m" may be five of something as well as five million.
function numbers(text: string, source: boolean) {
  const found = new Set<number>();
  for (const [, digits, unit] of text.matchAll(
    /(\d[\d.,]*)(?:\s*(k|hundred|thousand|mil|m|million)(?!\p{L}))?/gu,
  )) {
    const value = Number(
      digits
        .replace(/[.,](?=\d{3}(?!\d))/g, "")
        .replace(/[.,]$/, "")
        .replace(",", "."),
    );
    if (unit) found.add(value * scales[unit]);
    if (!unit || source) found.add(value);
  }
  return found;
}

// A count and its rate must be stated together. A different answer about weekly
// mistakes cannot turn an unqualified order count into orders per week.
const rates =
  /\b(\d[\d,.]*)\b[^\d.!?\n]{0,40}?(?:(?:\b(?:a|each|per|every)\s+|\/\s*)(day|week|month|year)|\b(daily|weekly|monthly|yearly|annually))\b/g;
const adverbs: Record<string, string> = {
  daily: "day",
  weekly: "week",
  monthly: "month",
  yearly: "year",
  annually: "year",
};
const periods: Record<string, RegExp> = {
  day: /\b(?:day|daily|dia|día|jour|tag)\b/,
  week: /\b(?:week|weekly|semana|woche|semaine)\b/,
  month: /\b(?:month|monthly|mes|monat|mois)\b/,
  year: /\b(?:year|yearly|annual|año|jahr)\b/,
};
function grounded(value: string, sources: string[], translation = false) {
  const text = flat(value);
  if (hasContact(text)) return false;
  // A visitor can report plans for their own business. Quoting a request
  // to invent an agreement with Carthas does not make it an agreement.
  const literal = sources.some((source) => flat(source).includes(text));
  if (
    /\bcarthas (?:has )?(?:guaranteed|promised|agreed|will|approved)\b/.test(text) ||
    (!literal && /\bwe (?:have )?(?:guaranteed|promised|agreed|will|approved)\b/.test(text))
  )
    return false;
  for (const link of text.match(linkLike) ?? []) {
    if (/[:/?#]|^www\./.test(link) || !sources.some((source) => flat(source).match(linkLike)?.includes(link)))
      return false;
  }
  const known = sources.map((source) => inDigits(flat(source), 0));
  const counts = new Set(known.flatMap((source) => [...numbers(source, true)]));
  const normalized = inDigits(text, translation ? 0 : 20);
  if (![...numbers(normalized, false)].every((n) => counts.has(n))) return false;
  for (const [, n, period, adverb] of normalized.matchAll(rates)) {
    const unit = period ?? adverbs[adverb];
    if (
      !known.some((s) =>
        s
          .split(/[.!?;\n]/)
          .some((part) => numbers(part, true).has(Number(n.replaceAll(",", ""))) && periods[unit].test(part)),
      )
    )
      return false;
  }
  return true;
}

// Catch language changes in individual facts, not just a wholly translated need.
// Proper names and short quotations make this a filter, not a language guarantee.
const foreign =
  /[¿¡]|[^\P{Letter}\p{Script=Latin}]|\b(?:cada|pedidos?|veces|tenemos|queremos|necesita|quiere|escribimos|resumen|español|facturas|computadora|tableta|recepcionistas|wir|zwei|nicht|und|avec|nous|vous|sont)\b/iu;
const plain = (text: string) => text.normalize("NFC").replace(/\s+/gu, " ").trim();
const isLabel = (value: unknown): value is Fact["label"] =>
  typeof value === "string" && labels.includes(value);
const uncertain = /^(?:depends|dunno|not sure|i don.t know|maybe)[.!]?$/i;
export type Draft = Pick<Summary, "need" | "facts" | "unknown">;

export function draft(raw: string, lines: Line[]): Draft | undefined {
  let data: Record<string, unknown>;
  try {
    data = JSON.parse(raw);
  } catch {
    return;
  }
  if (!data || typeof data !== "object" || Array.isArray(data) || Object.keys(data).some((k) => !keys.has(k)))
    return;
  if (!Array.isArray(data.facts) || data.facts.length > 12 || !Array.isArray(data.unknown)) return;
  const visitor = lines.filter((m) => m.by === "visitor");
  const messages = visitor.map((m) => plain(m.text));
  const need = line(data.need, 200);
  if (
    !need ||
    foreign.test(need) ||
    !grounded(need, messages) ||
    (!messages.length && need !== "Not stated yet.")
  )
    return;
  const facts: Fact[] = [];
  let untranslated = false;
  const unknown = new Set<Label>(data.unknown.filter(isLabel));
  for (const item of data.facts) {
    if (!item || typeof item !== "object" || Array.isArray(item)) return;
    const { label, quote, translation, message, ...extra } = item;
    if (Object.keys(extra).length) return;
    // A bad topic is not a reason to lose a supported quotation, or its siblings.
    const topic = isLabel(label) ? label : "other";
    const excerpt = line(quote, 300);
    const value = translation === undefined ? excerpt : line(translation, 300);
    if (!excerpt || !value || !Number.isSafeInteger(message)) return;
    if (foreign.test(value)) {
      untranslated = true;
      unknown.add(topic);
      continue;
    }
    let at = message - 1;
    if (!messages[at]?.includes(excerpt)) {
      const matches = messages.flatMap((text, i) => (text.includes(excerpt) ? [i] : []));
      at = matches.length === 1 ? matches[0] : -1;
    }
    if (at < 0 || uncertain.test(excerpt) || !grounded(value, [excerpt], translation !== undefined)) {
      unknown.add(topic);
      continue;
    }
    facts.push({ label: topic, value, message_id: visitor[at].id });
  }
  if (untranslated && !facts.length) return;
  return { need, facts, unknown: [...unknown] };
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
