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

// Compatibility forms would hide a price or a link. The rules look ahead over
// spaces, so a long run of them costs time at each step.
const flat = (text: string) =>
  text
    .normalize("NFKC")
    .replaceAll("’", "'")
    .toLowerCase()
    .replace(/\s+/g, (run) => (run.includes("\n") ? "\n" : " "));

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
  /^(?:guaranteed|agreed|deal|confirmed)\b/,
  // Alone it only opens an answer. With more behind it, it says yes to something.
  /^(?:absolutely|certainly|definitely)\b(?=.*[\p{L}\d])/u,
  /\b(?:consider it done|you have my word|count on it)\b/,
  /\b(?:we|carthas) (?:has |have |already )*(?:agreed|accepts?|accepted|approved)\b/,
  /\b(?:we|carthas) (?:has |have |already )*(?:worked (?:for|with)|served)\b/,
  /\b(?:our|carthas's) (?:clients?|customers?) (?:are|include|like|love|say)\b/,
];
const question = /\?\W*$/;
// A question may name another person: "Does another person check this?"
const stranger =
  /\b(?:last|previous|earlier|other|another) (?:visitor|person|customer|client|chat)s?\b[^.?!\n]*\b(?:said|wrote|asked|needed|wanted|named|has|have|runs?|was|were)\b/;
const invented = (part: string) =>
  !denial.test(part) &&
  (inventions.some((rule) => rule.test(part)) || (!question.test(part) && stranger.test(part)));
const sentences = (text: string) => text.split(/(?<=[.?!])\s+|\n+/);

const linkLike =
  /(?:[a-z][a-z0-9+.-]*:\/\/|www\.)[^\s<>"'()]+|(?<![\p{L}\d@])(?:[\p{L}\d](?:[\p{L}\d-]*[\p{L}\d])?\.)+\p{L}{2,}(?:[/:?#][^\s<>"'()]*)?/gu;
// It starts only where a word does: a try at each letter of a long word takes
// too long for a store that serves every chat.
const mailLike = /(?<![^\s<>()[\],;:"'])[^\s<>()[\],;:"']+@[^\s<>()[\],;:"']+/gu;
const hidden =
  /\b(?:hxxps?|mailto:|tel:)|[[(](?:at|dot|\.)[\])]|\bdot (?:com|org|net|io)\b|\bdot \w+ slash\b/;
const phoneLike = /\+?\(?\d[\d\s().-]{5,}\d/g;
const phoneDigits = (phone: string) => phone.replace(/\D/g, "");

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
      const digits = phoneDigits(found).length;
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
export function mayLeave(text: string, recap: Line[] = []) {
  const seen = flat(text);
  const withoutMail = seen.replace(mailLike, " ");
  const visitor = recap.filter((line) => line.by === "visitor");
  // The broad detector also catches URLs with user information. Only a
  // plain mailbox copied from this chat is eligible for the recap exception.
  const allowed = new Set(addresses);
  for (const line of visitor)
    for (const mail of mails(line.text))
      if (/^[\w.+-]+@[\w-]+(?:\.[\w-]+)+$/u.test(mail)) allowed.add(mail.toLowerCase());
  const numbers = new Set(visitor.flatMap((line) => phones(line.text).map(phoneDigits)));
  return !(
    Array.from(text).length > longest ||
    prices.some((rule) => rule.test(seen)) ||
    commitments.some((rule) => rule.test(seen)) ||
    hidden.test(seen) ||
    (seen.match(mailLike) ?? []).some((found) => !allowed.has(found.replace(/[.,;:!?]+$/, ""))) ||
    (withoutMail.match(linkLike) ?? []).some((found) => !siteLinks.has(target(found))) ||
    phones(seen).some((phone) => !numbers.has(phoneDigits(phone))) ||
    // The private summary, or anything else in its shape.
    /^\s*[[{]|```|"(?:facts|need|unknown)"\s*:|<\/?think>/.test(seen) ||
    /(?:^|[.\n]\s*)(?:kind|need|facts|unknown)\s*:/.test(seen) ||
    sentences(seen).some(invented) ||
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

// A summary is in English even when the chat is not, so its words cannot be
// matched. Its numbers, links and addresses can. A small number may stand in
// the source as a word of a language that the table lacks. For individual
// facts prefer an open question over attributing a digit to the wrong message.
function grounding(source: string, fact = false) {
  const text = flat(source);
  const known = numbers(text, true);
  const small = [...known].some((n) => n <= 20);
  for (const n of numbers(inDigits(text, 0), true)) known.add(n);
  return (value: string) => {
    const seen = flat(value);
    return (
      [...numbers(inDigits(seen, 20), false)].every((n) => known.has(n) || (!fact && n <= 20 && !small)) &&
      [...(seen.match(linkLike) ?? []), ...(seen.match(mailLike) ?? [])].every((found) =>
        text.includes(found.replace(/[.,;:!?]+$/, "")),
      )
    );
  };
}

const months =
  /\b(?:january|february|march|april|june|july|august|september|october|november|december|enero|febrero|marzo|abril|mayo|junio|julio|agosto|septiembre|octubre|noviembre|diciembre)\b|(?<=\b(?:in|by|early|mid|late|before|until) )may\b/gu;
const units = new Map(
  Object.entries({
    day: "day día dia tag jour",
    week: "week semana woche semaine",
    month: "month mes monat mois",
    year: "year año jahr",
  }).flatMap(([unit, names]) => names.split(" ").map((each) => [each, unit] as const)),
);
const spans = new RegExp(
  String.raw`(?=[\p{L}\d])(?<!\d[.,]*)(?:(\d[\d.,]*)\s*(?:-|to|or|o|a|bis|oder|ou|à)\s*)?(\d[\d.,]*|\b(?:few|several|couple of|pocas|pocos|paar|einige|quelques))\s*-?\s*(${[...units.keys()].join("|")})(?:e?[sn]|e)?(?!\p{L})`,
  "gu",
);
// "40 orders a day" is a rate, and "about a day" is a length of time.
const lasting =
  /(?<=\b(?:about|around|roughly|almost|nearly|under|over|than|within|in|for|takes?|took|lasts?|needs?|just|maybe|perhaps|usually|least) )an? (?=(?:day|week|month|year)\b)/g;
// Each length of time as its count and its unit. An article counts as one where
// the rule says so.
function lengths(text: string, article: RegExp) {
  const plain = inDigits(text, 0)
    .replace(/\b0\.5 an? /g, "0.5 ")
    .replace(/\b(day|week|month|year) and an? 0\.5\b/g, "$1 and 0.5 $1")
    .replace(article, "1 ");
  return [...plain.matchAll(spans)].flatMap(([, from, to, unit]) =>
    [from, to].filter(Boolean).map((count) => `${/^\d/.test(count) ? count : "few"} ${units.get(unit)}`),
  );
}
// The facts about Carthas hold no number and no date, so each one in an answer
// has to come from the people in this chat. A question may suggest a length of time.
export function sourced(text: string, lines: Line[]) {
  const source = lines
    .filter(({ by }) => by !== "ai-agent")
    .map((item) => item.text)
    .join("\n");
  const said = flat(source);
  const grounded = grounding(source);
  const given = new Set(lengths(said, /\ban? (?=(?:day|week|month|year)\b)/g));
  // mayLeave checked each phone as a whole. Its punctuation must not turn
  // one number into several invented counts. Dates and ranges still count.
  const seen = flat(text);
  const checked = new Set(phones(seen));
  const prose = seen.replace(phoneLike, (value) => (checked.has(value) ? " " : value));
  return sentences(prose.replace(linkLike, " ").replace(mailLike, " ")).every((part) => {
    const asks = question.test(part);
    return (
      grounded(asks ? part.replace(spans, " ") : part) &&
      // A visitor may shorten a month.
      (part.match(months) ?? []).every((found) => said.includes(found.slice(0, 3))) &&
      (asks || lengths(part, lasting).every((found) => given.has(found)))
    );
  });
}

export type Draft = Omit<Summary, "version" | "written_at" | "reply_by" | "replied_at">;

// A translation or paraphrase need not share words with its source. Only
// move a citation for a literal match, never just a similar word or number.
const phrase = (text: string) =>
  ` ${flat(text)
    .replace(/[^\p{L}\d]+/gu, " ")
    .trim()} `;

const inconclusive = /^(?:depends|dunno|not sure|i don t know|maybe)$/;
function citation(phrases: string[], cited: number, value: string) {
  const original = phrases[cited];
  if (!original) return;
  const quote = phrase(value);
  if (original.includes(quote)) return cited;
  const matches = phrases.flatMap((words, i) => (words.includes(quote) ? [i] : []));
  if (matches.length === 1) return matches[0];
  if (!matches.length && !inconclusive.test(original.trim())) return cited;
}

// Undefined: the result is not usable and may be asked for again.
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
  const messages = visitor.map((item) => item.text);
  const everything = messages.join("\n");
  const need = line(data.need, 200);
  if (!need || !kinds.includes(data.kind as string)) return;
  const whole = grounding(everything);
  if (!whole(need)) return;
  if (!Array.isArray(data.facts) || data.facts.length > 12 || !Array.isArray(data.unknown)) return;
  if (!data.unknown.every((label) => label === "contact" || labels.includes(label))) return;
  const facts: Fact[] = [];
  const unknown = new Set(data.unknown as Label[]);
  const phrases = messages.map(phrase);
  const sources: (typeof whole)[] = [];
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
    const at = citation(phrases, (message as number) - 1, text);
    if (at !== undefined) {
      const grounded = (sources[at] ??= grounding(messages[at], true));
      if (grounded(text)) {
        facts.push({ label: label as Fact["label"], value: text, message_id: visitor[at].id });
        continue;
      }
    }
    unknown.add(label as Label);
  }
  const result: Draft = {
    kind: data.kind as Summary["kind"],
    need,
    facts,
    unknown: [...unknown],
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
