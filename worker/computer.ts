import { random } from "./keys.ts";
import { publicKey, text } from "./pairing.ts";
import type { Env } from "./store.ts";

type Body = Record<string, unknown>;
const id = (value: unknown): value is string => !!text(value, 64);
const number = (value: unknown): value is number => Number.isSafeInteger(value);

// null means the caller is not the owner; undefined, that the call makes no sense.
export async function computer(body: Body, env: Env): Promise<object | null | undefined> {
  const outside = env.OUTSIDE.getByName("outside"),
    chat = env.CHAT.getByName("chat");
  if (body.call === "challenge") return { challenge: await outside.challenge() };
  if (body.call === "open") {
    if (!id(body.challenge) || !text(body.signature, 100)) return null;
    const pass = await outside.open(body.challenge, body.signature as string);
    return pass ? { pass } : null;
  }
  if (!id(body.pass) || !(await outside.holds(body.pass))) return null;
  const before = body.before === undefined || number(body.before) ? body.before : undefined;
  switch (body.call) {
    case "phones":
      return { paired: await chat.phones(), unpaired: await outside.unpaired() };
    case "pair":
      return chat.issueLink();
    case "unpair": {
      if (!id(body.phone)) return;
      // The receipt goes to the phone in its last alert, never to the Mac.
      const changed = await chat.unpair(body.phone);
      return { out: !!changed || (await outside.revoked(body.phone)), unlinked: changed?.unlinked };
    }
    case "chats":
      return chat.chats(before);
    case "chat":
      return id(body.id) ? chat.conversation(body.id, before) : undefined;
    case "delete":
      return id(body.id) ? { deleted: await chat.remove(body.id) } : undefined;
    case "site":
      return typeof body.open === "boolean" ? chat.switchSite(body.open) : undefined;
    case "copies":
      return outside.copies();
    case "allow-copies":
      if (!text(body.key, 100) || !(await publicKey(body.key as string).catch(() => undefined))) return;
      return outside.allowCopies(body.key as string);
    case "loss":
      return number(body.time) ? chat.loss(body.time) : undefined;
    case "restore": {
      if (!number(body.time)) return;
      const history = random();
      // A restore always ends the object that answers this call. A new stub
      // starts its successor, which reconciles before it replies.
      await chat.restore(body.time, history).catch(() => undefined);
      const result = await env.CHAT.getByName("chat").restoration();
      return result?.history === history ? result : {};
    }
  }
}
