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

// A visitor may take back an earlier destination while a person has the floor.
export function withdraws(text: string) {
  return /\b(?:withdraw|(?:remove|forget) (?:my|the) (?:email|address|phone|number)|(?:do not|don[’']t) (?:reply|contact|call|email|use (?:my|the|that|this) (?:email|address|phone|number))|(?:not|isn[’']t) (?:my (?:email|address|phone|number)|mine))\b/i.test(
    text,
  );
}
