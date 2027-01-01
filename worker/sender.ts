import { bytes, day, encode, fingerprint, type KV } from "./keys.ts";
import { localDay } from "./budget.ts";

export function prefix(address: string) {
  if (!address.includes(":")) return address;
  const [left, right = ""] = address.split("::");
  const group = (s: string) => (s ? s.split(":") : []);
  const a = group(left),
    b = group(right);
  return [...a, ...Array(8 - a.length - b.length).fill("0"), ...b]
    .slice(0, 4)
    .map((s) => parseInt(s, 16).toString(16))
    .join(":");
}

// A hibernating socket cannot reread the network address. Seal only the keyed
// digest, under a fresh nonce for each connection, never the address itself.
export type Ticket = { nonce: number[]; sealed: number[]; expires: number };
async function wrappingKey(secret: string) {
  return crypto.subtle.importKey(
    "raw",
    await crypto.subtle.digest("SHA-256", bytes(`socket/${secret}`)),
    "AES-GCM",
    false,
    ["encrypt", "decrypt"],
  );
}
export async function issueTicket(address: string, secret: string, now: number): Promise<Ticket> {
  const key = await crypto.subtle.importKey("raw", bytes(secret), { name: "HMAC", hash: "SHA-256" }, false, [
    "sign",
  ]);
  const digest = await crypto.subtle.sign("HMAC", key, bytes(prefix(address)));
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const sealed = await crypto.subtle.encrypt({ name: "AES-GCM", iv }, await wrappingKey(secret), digest);
  return { nonce: [...iv], sealed: [...new Uint8Array(sealed)], expires: now + day };
}
export async function identify(ticket: Ticket, secret: string, now: number) {
  if (now >= ticket.expires) return;
  const digest = encode(
    await crypto.subtle.decrypt(
      { name: "AES-GCM", iv: new Uint8Array(ticket.nonce) },
      await wrappingKey(secret),
      new Uint8Array(ticket.sealed),
    ),
  );
  const tag = (purpose: string) => fingerprint(`${purpose}/${digest}`);
  const period = Math.floor(now / day);
  const local = await tag(localDay(now));
  const halfDay = Math.floor((2 * now) / day);
  return {
    identifiedAt: now,
    sender: await tag(String(period)),
    previous: await tag(String(period - 1)),
    localSender: localDay(now - day) === localDay(now) ? await fingerprint(local) : local,
    pairing: [await tag(`pair/${halfDay}`), await tag(`pair/${halfDay - 1}`)],
  };
}

// Salt each row independently. No sender key survives from one accepted start or
// unusable answer to another, and each row expires exactly one day after its own.
export async function traffic(
  kv: KV,
  now: number,
  tags: { sender: string; previous: string },
  operation: string,
  what: "start" | "unusable" = "start",
) {
  const times: number[] = [];
  const rows = [...kv.list<{ value: { at: number; hash: string }; until: number }>({ prefix: `${what}/` })];
  const hash = (key: string, at: number) =>
    fingerprint(`${key}/${Math.floor(at / day) === Math.floor(now / day) ? tags.sender : tags.previous}`);
  await Promise.all(
    rows.map(async ([key, { value, until }]) => {
      if (until > now && (await hash(key, value.at)) === value.hash) times.push(value.at);
    }),
  );
  const key = `${what}/${operation}`;
  return { times, key, hash: await hash(key, now) };
}
