import { summaryCost } from "../budget.ts";
import { bytes } from "../keys.ts";
import type { Turn } from "./prompt.ts";

export const base = "https://opencode.ai/inference/go";
export const endpoint = `${base}/openai/v1/chat/completions`;
export const catalog = `${base}/v1/models`;
export const model = "deepseek-v4.1-flash";
const revision = "deepseek/deepseek-v4.1-flash-1214";
// Peak Go prices in billionths of a dollar for one token.
export const rates = { input: 300, output: 1200 };
export const inputCap = 8192;
export const outputCap = 1024;

// With no history replay, count every byte of the two actual messages, including
// JSON escaping, instead of trusting an earlier receipt. The published byte-level
// tokenizer does not expand text. Allow eight template markers per turn plus 64 for JSON mode.
export function inputBound(messages: Turn[]) {
  const total = messages.reduce((sum, m) => sum + bytes(m.content).length + 8, 64);
  return total <= inputCap ? total : undefined;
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

function receipt(usage: unknown, bound: number): Receipt | undefined {
  const billing = field(usage, "opencode");
  const list = field(billing, "list_cost");
  const allowance = field(billing, "allowance");
  const tokens = field(billing, "tokens");
  if (
    field(usage, "cost") !== 0 ||
    field(billing, "billing_source") !== "go" ||
    typeof list !== "number" ||
    !(list > 0) ||
    typeof allowance !== "number" ||
    !(allowance > 0) ||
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
  // Go can count less than list price against its shared plan. Never let
  // that discount, or a zero cash charge, expand the site's allocation.
  const cost = Math.max(list, allowance);
  // Remove binary noise far below a billionth before rounding up.
  const billed = Math.ceil(Number((cost * 1e9).toFixed(3)));
  if (
    !sum ||
    sum > bound ||
    output > outputCap ||
    billed > summaryCost ||
    billed > sum * rates.input + output * rates.output
  )
    return;
  return { cost: billed, input: sum };
}

function refused(status: number, body: string, probe: boolean): Reply {
  // An exhausted Go window can also name a retry time. Never test the
  // boundary by sending the visitor's message again.
  if (status === 402 || status === 429) return { kind: "stop", why: "billing" };
  if (status === 400)
    return /content exists risk/i.test(body)
      ? { kind: "declined" }
      : { kind: "failed", again: false, delivered: true };
  // OpenCode uses 403 for both content and access. Only a summary without
  // visitor text can confirm that the account itself cannot use the model.
  if (status === 403 && !probe)
    return /content[ _-]?(?:policy|filter)|moderation/i.test(body) ? { kind: "declined" } : { kind: "check" };
  if ([401, 403, 404, 410].includes(status)) return { kind: "stop", why: "access" };
  return { kind: "failed", again: status === 408 || status >= 500 };
}

export function requestBody(messages: Turn[]) {
  return {
    model,
    messages,
    thinking: { type: "disabled" },
    max_tokens: outputCap,
    stream: false,
    response_format: { type: "json_object" },
  };
}

export async function ask(
  key: string,
  session: string,
  purpose: "summary" | "probe",
  messages: Turn[],
  bound: number,
  limit: number,
): Promise<Reply> {
  let status: number, body: string;
  try {
    const response = await fetch(endpoint, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${key}`,
        "Content-Type": "application/json",
        "User-Agent": "carthas-intake/1.0",
        "x-opencode-session": session,
      },
      body: JSON.stringify(requestBody(messages)),
      redirect: "manual",
      signal: AbortSignal.timeout(limit),
    });
    status = response.status;
    // The time limit covers the body too, so nothing is read from a part.
    body = await response.text();
  } catch {
    return { kind: "failed", again: true };
  }
  if (status !== 200) return refused(status, body, purpose === "probe");
  let data: unknown;
  try {
    data = JSON.parse(body);
  } catch {
    return { kind: "failed", again: true };
  }
  const usage = field(data, "usage");
  if (usage === undefined || usage === null) return { kind: "failed", again: true };
  const named = field(data, "model");
  const paid = receipt(usage, bound);
  if (!paid || (named !== model && named !== revision && named !== revision.split("/")[1]))
    return { kind: "stop", why: "discrepancy", cost: paid?.cost };
  const choices = field(data, "choices");
  const choice = Array.isArray(choices) && choices.length === 1 ? choices[0] : undefined;
  const message = field(choice, "message");
  const text = field(message, "content");
  if (field(message, "reasoning_content") || field(message, "tool_calls"))
    return { kind: "stop", why: "discrepancy", cost: paid.cost };
  const finish = field(choice, "finish_reason");
  if (finish === "content_filter" || field(message, "refusal")) return { kind: "declined", cost: paid.cost };
  if (finish !== "stop" || typeof text !== "string" || !text.trim())
    return { kind: "failed", again: true, cost: paid.cost };
  return { kind: "text", text, ...paid };
}

// The public list needs no key and costs nothing. Undefined means unreadable,
// which is not evidence of a change.
export async function approved(limit: number): Promise<boolean | undefined> {
  let rows: unknown;
  try {
    const response = await fetch(catalog, { redirect: "manual", signal: AbortSignal.timeout(limit) });
    if (response.status !== 200) return;
    rows = field(await response.json(), "data");
  } catch {
    return;
  }
  if (!Array.isArray(rows)) return;
  const row = rows.find((item) => field(item, "id") === model);
  const go = field(row, "go");
  const tariff = field(row, "cost");
  const price = field(tariff, "text");
  const peaks = field(tariff, "multipliers");
  // The approved tariff has at most one peak rule. Do not guess how
  // overlapping rules combine or rely on the price at dispatch time.
  if (peaks !== undefined && (!Array.isArray(peaks) || peaks.length > 1)) return false;
  const factor = Array.isArray(peaks) && peaks.length ? field(peaks[0], "factor") : 1;
  if (typeof factor !== "number" || !(factor >= 1)) return false;
  const input = field(field(price, "input"), "price");
  const read = field(field(field(price, "input"), "cache"), "read");
  const output = field(field(price, "output"), "price");
  // Prices are dollars for a million tokens: thousandths of our unit.
  const within = (value: unknown, most: number) =>
    typeof value === "number" && value > 0 && value * 1000 * factor <= most;
  return (
    field(row, "canonical_id") === revision &&
    field(go, "training") === false &&
    field(go, "zdr") === true &&
    field(field(go, "monthly_usage"), "go") === 100 &&
    within(input, rates.input) &&
    within(read, rates.input) &&
    within(output, rates.output)
  );
}
