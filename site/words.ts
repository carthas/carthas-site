import deck from "./data/generated/en.json" with { type: "json" };
import rules from "./data/generated/en-rules.json" with { type: "json" };

export type WordKey = keyof typeof deck | keyof typeof rules.shared;
const shared = new Map(Object.entries(rules.shared));
const limits = new Map(Object.entries(rules.limits));
const entries = new Map(Object.entries(deck));
const counts = new Intl.NumberFormat("en-US", { signDisplay: "never" });

// Return plain words for both mail and pages. Only the layout knows the escaping context.
export function words(id: WordKey, values: Record<string, string | number> = {}): string {
  const key = shared.get(id) ?? id;
  const entry = entries.get(key);
  if (!entry) throw new Error(`Unknown English key: ${id}`);
  let template: string;
  if (typeof entry === "string") {
    template = entry;
  } else {
    const count = values.count;
    if (typeof count !== "number" || !Number.isSafeInteger(count) || count < 0) {
      throw new RangeError(`Invalid count: ${id}`);
    }
    template = count === 1 ? entry.one : entry.other;
  }

  // Replace once, even when a visitor typed another field name or a replacement pattern.
  const unused = new Set(Object.keys(values));
  const result = template.replace(/\{(\w+)\}/g, (_, field: string) => {
    if (!Object.hasOwn(values, field)) throw new Error(`Missing ${field}: ${id}`);
    unused.delete(field);
    const value = values[field];
    if (field === "count" && typeof value === "number") return counts.format(value);
    if (typeof value !== "string" || !value.trim()) throw new Error(`Invalid ${field}: ${id}`);
    return value;
  });
  if (unused.size) throw new Error(`Unexpected fields: ${id}`);
  const limit = limits.get(key);
  if (limit !== undefined && Array.from(result).length > limit) throw new RangeError(`Too long: ${id}`);
  return result;
}
