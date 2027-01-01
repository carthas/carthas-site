import { answerCost, summaryCost } from "../budget.ts";
import { bytes, fingerprint } from "../keys.ts";
import { instructions, summaryRequest, type Line, type Turn } from "./prompt.ts";

export const base = "https://opencode.ai/inference";
export const endpoint = `${base}/openai/v1/chat/completions`;
export const catalog = `${base}/v1/models`;
export const model = "deepseek-v4.1-flash";
const revision = "deepseek/deepseek-v4.1-flash-1214";
// Undiscounted prices in billionths of a dollar for one token.
export const rates = { input: 300, output: 1200 };
export const inputCap = 8192;
export const caps = { answer: 384, summary: 1024 };
export type Kind = keyof typeof caps;
export const holds = { answer: answerCost, summary: summaryCost };

// Counted with the tokenizer.json published for this model revision. Another
// text falls back to its bytes: that tokenizer is byte-level and changes no
// text first, so a text never has more tokens than UTF-8 bytes.
export const fixed = { print: "WPz7yRb_dPlYRXmEIQI9TYq8BGXcyAUKiInpx0dvbrw", tokens: 1425 };
// The published template adds at most three markers and one blank line to a turn.
const turnTokens = 8;
const formatTokens = 64;
const size = (text: string) => bytes(text).length + turnTokens;

// What the provider billed as the input of an earlier request in this chat.
export type Billed = { print: string; through: number; tokens: number };

// Every request repeats the earlier ones word for word, so billed input covers
// the instructions and all messages up to that point. Undefined: do not ask.
export async function inputBound(lines: Line[], notes: string[], kind: Kind, billed?: Billed) {
  const print = await fingerprint(instructions);
  const known = billed?.print === print ? billed : undefined;
  let total =
    (known?.tokens ?? (print === fixed.print ? fixed.tokens : bytes(instructions).length)) + turnTokens;
  // The heading before each message is program text of at most 48 bytes.
  for (const line of lines) if (line.n > (known?.through ?? 0)) total += size(line.text) + 48;
  const summary = total + size(summaryRequest) + formatTokens;
  if (kind === "summary") return summary <= inputCap ? summary : undefined;
  for (const note of notes) total += size(note);
  // An answer may go out only while its chat still fits a summary.
  return Math.max(total, summary + caps.answer + turnTokens) <= inputCap ? total : undefined;
}

export type Refusal = "billing" | "access" | "discrepancy";
export type Reply =
  | { kind: "text"; text: string; cost: number; input: number }
  | { kind: "declined"; cost?: number }
  // A retry needs its own hold. The ledger charges the first one in full after five minutes without a cost.
  | { kind: "failed"; again: boolean; delivered?: boolean; cost?: number }
  | { kind: "check"; cost?: never }
  | { kind: "stop"; why: Refusal; cost?: number };

type Receipt = { cost: number; input: number };
const count = (n: unknown): n is number => Number.isSafeInteger(n) && (n as number) >= 0;
const field = (value: unknown, name: string): unknown =>
  value !== null && typeof value === "object" ? (value as Record<string, unknown>)[name] : undefined;

function receipt(usage: unknown, kind: Kind, bound: number): Receipt | undefined {
  const cost = field(usage, "cost");
  const billing = field(usage, "opencode");
  const tokens = field(billing, "tokens");
  if (
    typeof cost !== "number" ||
    !(cost > 0) ||
    field(billing, "billing_source") !== "balance" ||
    field(billing, "estimated")
  )
    return;
  const input = ["input", "cache_read", "cache_write_5m", "cache_write_1h"].map(
    (name) => field(tokens, name) ?? 0,
  );
  const output = field(tokens, "output");
  const prompt = field(usage, "prompt_tokens");
  if (!input.every(count) || !count(output) || !count(prompt) || field(tokens, "reasoning") !== 0) return;
  const sum = Math.max(
    prompt,
    input.reduce((a, b) => a + b, 0),
  );
  // Remove binary noise far below a billionth before rounding up.
  const billed = Math.ceil(Number((cost * 1e9).toFixed(3)));
  if (
    !sum ||
    sum > bound ||
    output > caps[kind] ||
    billed > holds[kind] ||
    billed > sum * rates.input + output * rates.output
  )
    return;
  return { cost: billed, input: sum };
}

function refused(status: number, headers: Headers, body: string, probe: boolean): Reply {
  // The provider names no code for a spent budget, only this sentence.
  if (
    status === 402 ||
    (status === 429 && (/budget|funds|balance/i.test(body) || !headers.has("Retry-After")))
  )
    return { kind: "stop", why: "billing" };
  if (status === 400)
    return /content exists risk/i.test(body)
      ? { kind: "declined" }
      : { kind: "failed", again: false, delivered: true };
  // OpenCode uses 403 for both content and access. Only a question without
  // visitor text can confirm that the account itself cannot use the model.
  if (status === 403 && !probe)
    return /content[ _-]?(?:policy|filter)|moderation/i.test(body) ? { kind: "declined" } : { kind: "check" };
  if ([401, 403, 404, 410].includes(status)) return { kind: "stop", why: "access" };
  return { kind: "failed", again: status === 408 || status === 429 || status >= 500 };
}

export function requestBody(kind: Kind, messages: Turn[]) {
  return {
    model,
    messages,
    thinking: { type: "disabled" },
    max_tokens: caps[kind],
    stream: false,
    ...(kind === "summary" ? { response_format: { type: "json_object" } } : {}),
  };
}

export async function ask(
  key: string,
  purpose: Kind | "probe",
  messages: Turn[],
  bound: number,
  limit: number,
): Promise<Reply> {
  const kind = purpose === "probe" ? "answer" : purpose;
  let status: number, headers: Headers, body: string;
  try {
    const response = await fetch(endpoint, {
      method: "POST",
      headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
      body: JSON.stringify(requestBody(kind, messages)),
      redirect: "manual",
      signal: AbortSignal.timeout(limit),
    });
    ({ status, headers } = response);
    // The time limit covers the body too, so nothing is read from a part.
    body = await response.text();
  } catch {
    return { kind: "failed", again: true };
  }
  if (status !== 200) return refused(status, headers, body, purpose === "probe");
  let data: unknown;
  try {
    data = JSON.parse(body);
  } catch {
    return { kind: "failed", again: true };
  }
  const usage = field(data, "usage");
  if (usage === undefined || usage === null) return { kind: "failed", again: true };
  const named = field(data, "model");
  const paid = receipt(usage, kind, bound);
  if (!paid || (named !== model && named !== revision && named !== revision.split("/")[1]))
    return { kind: "stop", why: "discrepancy", cost: paid?.cost };
  const choices = field(data, "choices");
  const choice = Array.isArray(choices) && choices.length === 1 ? choices[0] : undefined;
  const message = field(choice, "message");
  const text = field(message, "content");
  if (field(message, "reasoning_content") || field(message, "tool_calls"))
    return { kind: "stop", why: "discrepancy", cost: paid.cost };
  const finish = field(choice, "finish_reason");
  if (finish === "content_filter") return { kind: "declined", cost: paid.cost };
  if (finish !== "stop" || typeof text !== "string" || !text.trim())
    return { kind: "failed", again: true, cost: paid.cost };
  return { kind: "text", text, ...paid };
}

// The public list needs no key and costs nothing. Undefined means unreadable,
// which is not evidence of a change.
export async function approved(limit: number): Promise<boolean | undefined> {
  let rows: unknown;
  try {
    const response = await fetch(catalog, { signal: AbortSignal.timeout(limit) });
    if (response.status !== 200) return;
    rows = field(await response.json(), "data");
  } catch {
    return;
  }
  if (!Array.isArray(rows)) return;
  const row = rows.find((item) => field(item, "id") === model);
  const price = field(field(row, "cost"), "text");
  const input = field(field(price, "input"), "price");
  const read = field(field(field(price, "input"), "cache"), "read");
  const output = field(field(price, "output"), "price");
  // Prices are dollars for a million tokens: thousandths of our unit.
  const within = (value: unknown, most: number) => typeof value === "number" && value * 1000 <= most;
  return (
    field(row, "canonical_id") === revision &&
    within(input, rates.input) &&
    within(read, rates.input) &&
    within(output, rates.output)
  );
}
