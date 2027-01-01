// A reply destination is a whole answer to the optional contact question, never an address
// extracted from the conversation. This checks its shape, not ownership.
export function contact(value: string): { email?: string; phone?: string } | undefined {
  if (value.length > 254 || /[\p{C}]/u.test(value)) return;
  if (/^[\p{L}\d.!#$%&'*+/=?^_`{|}~-]+@[\p{L}\d-]+(?:\.[\p{L}\d-]+)+$/u.test(value) && !value.includes(".."))
    return { email: value };
  if (value.length > 40 || !/^\+?\(?\d[\d .()/-]*\d$/.test(value)) return;
  const digits = value.replace(/\D/g, "");
  if (digits.length < 7 || digits.length > 15) return;
  if (
    /^(?:19|20)\d{2}(?:0[1-9]|1[0-2])(?:[0-2]\d|3[01])$/.test(digits) ||
    /^\d{1,2}[-./]\d{1,2}[-./]\d{4}$/.test(value)
  )
    return;
  if (/^\d{1,2}\.\d\d\s*-\s*\d{1,2}\.\d\d$/.test(value)) return;
  const range = /^(\d+) *- *(\d+)$/.exec(value);
  if (range) {
    const from = Number(range[1]),
      to = Number(range[2]);
    if (from < to && ((from >= 1900 && to < 2100) || (from % 50 === 0 && to % 50 === 0))) return;
  }
  return { phone: value };
}

// A slash can be part of a number or separate two numbers too long to pass
// together. Keep the reply question's date, hours and price-range exclusions.
export function hasPhone(text: string) {
  const normalized = text.normalize("NFKC").replace(/\p{Dash}/gu, "-");
  for (const [run] of normalized.matchAll(/\+?\(?\d[\d .()\/-]*\d/g)) {
    if (contact(run)?.phone) return true;
    if (run.includes("/") && run.split("/").some((part) => contact(part.trim())?.phone)) return true;
  }
  return false;
}

export function hasContact(text: string) {
  return text.includes("@") || hasPhone(text);
}

// Match requests about the visitor, not reports like “customers don't call back”.
export function withdraws(text: string) {
  const value = text.trim().toLowerCase().replace(/[’']/g, "").replace(/\s+/g, " ");
  return (
    /^(?:please[ ,]+)?(?:no reply(?: needed)?|withdraw|(?:dont|do not|never) (?:reply|call|text|email|mail|phone|contact))(?: please)?[.!]?$/u.test(
      value,
    ) ||
    /(?:^|[.!?,;:] |\bplease[ ,]+)(?:dont|do not|stop|never) (?:(?:reply(?:ing)? to|(?:call|text|email|mail|phone|contact)(?:ing)?|phoning) (?:me|us)|send(?:ing)? me (?:an? )?(?:email|message|reply))\b/.test(
      value,
    ) ||
    /\bi (?:dont|do not) want (?:a |any )?(?:reply|response|contact)\b/.test(value) ||
    /\b(?:delete|forget|remove|withdraw|(?:dont|do not) use) (?:my|the|that|this) (?:e-?mail|address|phone|number|contact|details)\b/.test(
      value,
    ) ||
    /\b(?:that|this|the) (?:e-?mail|address|phone|number) (?:is not|isnt) mine\b|\b(?:that|this|it)(?:s not| is not| isnt) my (?:email|address|number)\b/.test(
      value,
    )
  );
}
