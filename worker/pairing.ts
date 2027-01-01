import { bytes, current, expiring, fingerprint, minute, random, type KV } from "./keys.ts";
import type { Head } from "./inventory.ts";

export const site = "https://carthas.com";
export type Phone = {
  installation: string;
  signing: string;
  alert: string;
  service: "apple" | "google";
  address: string;
  name: string;
  app: string;
  pairedAt?: number;
  lastConnected?: number;
};
export type PairRequest = Phone & { code: string; challenge: string; signature: string };
type Receipt = { phone: string; history: string; last: number };
export type Link = { hash: string; expires: number; binding?: string; receipt?: Receipt };
const ten = 10 * minute;

function decode(text: string, size: number) {
  if (typeof text !== "string" || !/^[a-zA-Z0-9_-]+$/.test(text) || text.length !== Math.ceil((size * 4) / 3))
    throw Error("Encoding");
  const raw = atob(text.replaceAll("-", "+").replaceAll("_", "/"));
  return Uint8Array.from(raw, (c) => c.charCodeAt(0));
}
// Async, so that text that is no key rejects like a wrong key does, instead of throwing at the call.
export async function publicKey(value: string) {
  return crypto.subtle.importKey("raw", decode(value, 65), { name: "ECDSA", namedCurve: "P-256" }, false, [
    "verify",
  ]);
}
export async function validProof(signing: string, signature: string, payload: unknown[]) {
  try {
    return await crypto.subtle.verify(
      { name: "ECDSA", hash: "SHA-256" },
      await publicKey(signing),
      decode(signature, 64),
      bytes(JSON.stringify(payload)),
    );
  } catch {
    return false;
  }
}
export function challenge(kv: KV, now: number) {
  const token = random();
  expiring(kv, `proof/${token}`, true, now + ten);
  return token;
}
// The outside list keeps challenges and passes: a restore of the chat store
// would otherwise bring back a pass, or end the run that asked for the restore.
export async function open(
  kv: KV,
  now: number,
  owner: string,
  token: string,
  signature: string,
  purpose: "computer" | "copy" = "computer",
  grant = owner,
) {
  const key = `proof/${token}`;
  const fresh = current<boolean>(kv, key, now);
  // Used up before the first await, so two answers cannot share a challenge.
  kv.delete(key);
  if (!fresh || !(await validProof(owner, signature, [token, site, purpose]))) return;
  const pass = random();
  expiring(kv, `${purpose === "copy" ? "copy-pass" : "pass"}/${await fingerprint(pass)}`, grant, now + ten);
  return pass;
}
// A new owner key ends the passes of the old one with the deployment that sets it.
export async function holds(
  kv: KV,
  now: number,
  grant: string,
  pass: string,
  purpose: "computer" | "copy" = "computer",
) {
  return (
    !!grant &&
    current<string>(kv, `${purpose === "copy" ? "copy-pass" : "pass"}/${await fingerprint(pass)}`, now) ===
      grant
  );
}
const count = (kv: KV) => [...kv.list({ prefix: "phone/", limit: 5 })].length;
export async function issue(kv: KV, now: number) {
  if (count(kv) >= 5) return { error: "full" } as const;
  const code = random(),
    expires = now + ten;
  expiring(kv, "pair-link", { hash: await fingerprint(code), expires }, expires);
  return { code, expires };
}
export const text = (s: unknown, max: number) =>
  typeof s === "string" && s.trim() && s.length <= max && !s.includes("\0");

export async function pair(
  kv: KV,
  now: number,
  senders: string[],
  request: PairRequest,
): Promise<Receipt | { error: "too-many" | "code" | "full" }> {
  const token = `proof/${text(request?.challenge, 43) ? request.challenge : "invalid"}`;
  const fresh = current<boolean>(kv, token, now);
  kv.delete(token);
  const mistakes: number[][] = [];
  for (const tag of senders) {
    const times = current<number[] | "blocked">(kv, `bad/${tag}`, now) ?? [];
    if (times === "blocked") return { error: "too-many" };
    mistakes.push(times.filter((t) => t > now - ten));
  }
  function refuse() {
    // The lock expires from the fifth mistake, not the oldest one in the window.
    const next = mistakes.flat().length >= 4 ? "blocked" : [...mistakes[0], now];
    expiring(kv, `bad/${senders[0]}`, next, now + ten);
    return { error: "code" } as const;
  }
  const link = current<Link>(kv, "pair-link", now);
  if (!fresh || !link || !text(request?.code, 43) || (await fingerprint(request.code)) !== link.hash)
    return refuse();
  const { installation, signing, alert, service, address, name, app } = request;
  if (
    Object.keys(request).length !== 10 ||
    !text(installation, 64) ||
    !text(address, 400) ||
    !text(name, 120) ||
    !text(app, 20) ||
    !["apple", "google"].includes(service) ||
    signing === alert
  )
    return refuse();
  const data = [site, link.hash, installation, signing, alert, service, address, name, app];
  if (!(await validProof(signing, request.signature, [request.challenge, ...data]))) return refuse();
  try {
    await publicKey(alert);
  } catch {
    return refuse();
  }
  const binding = await fingerprint(JSON.stringify(data));
  if (link.receipt)
    return binding === link.binding && kv.get(`phone/${link.receipt.phone}`) ? link.receipt : refuse();
  if (count(kv) >= 5) return { error: "full" };
  const phone = random();
  const receipt = { phone, history: kv.get<Head>("head")!.history, last: kv.get<number>("last") ?? 0 };
  const device: Phone = { installation, signing, alert, service, address, name, app };
  // The enclosing object serializes proof checks. No await may split the
  // implicit storage transaction that installs the phone and consumes the link.
  kv.put(`phone/${phone}`, { ...device, pairedAt: now });
  expiring(kv, "pair-link", { ...link, binding, receipt }, link.expires);
  return receipt;
}
