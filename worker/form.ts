import { address, fields, mark, oneLine, problems, sentPage, type Typed } from "../site/contact.ts";
import { siteOrigin } from "../site/link.ts";
import { words } from "../site/words.ts";
import { api } from "./api.ts";
import type { OwnerMail } from "./owner.ts";
import type { Post } from "./post.ts";
import { refused } from "./refused.ts";

const most = 20 * 1024;
const nothing: Typed = { name: "", email: "", message: "" };

/** The first 20 KB of the body, and whether there was more. */
async function head(request: Request) {
  const kept = new Uint8Array(most);
  let size = 0;
  const reader = request.body?.getReader();
  for (;;) {
    const read = await reader?.read();
    if (!read || read.done) return { bytes: kept.subarray(0, size), cut: false };
    const room = most - size;
    kept.set(read.value.subarray(0, room), size);
    size += Math.min(read.value.length, room);
    if (read.value.length > room) {
      await reader?.cancel();
      return { bytes: kept, cut: true };
    }
  }
}

async function read(request: Request) {
  const type = request.headers.get("Content-Type") ?? "";
  const { bytes, cut } = await head(request);
  // Close the part that the limit cut, so that the fields before it and its own beginning can be read.
  const boundary = cut && /boundary="?([^";]+)/.exec(type)?.[1];
  const body = new Blob(boundary ? [bytes, `\r\n--${boundary}--\r\n`] : [bytes]);
  const form = await new Response(body, { headers: { "Content-Type": type } }).formData();
  const text = (name: string) => {
    const value = form.get(name);
    // Browsers post every line break as two characters, but count and show it as one.
    return typeof value === "string" ? value.replace(/\r\n?/g, "\n") : "";
  };
  const typed = Object.fromEntries(fields.map((field) => [field, text(field)])) as Typed;
  // The limit can fall inside a character.
  if (cut) typed.message = typed.message.replace(/\ufffd$/, "");
  return { typed, trapped: !!text("website"), cut };
}

// The site's no-referrer policy turns the Origin of a plain form into "null", so the browser's own word counts too.
function fromHere(request: Request) {
  return (
    request.headers.get("Sec-Fetch-Site") === "same-origin" ||
    request.headers.get("Origin") === new URL(request.url).origin
  );
}

/** The form of Contact, which needs neither the chat nor its store. design/contact/form.md lists the steps. */
export async function contact(
  request: Request,
  post: Post,
  mail: () => OwnerMail | undefined,
  later: (work: Promise<unknown>) => void,
) {
  // Every deployed version also answers on public addresses of its own, with the owner's secrets.
  if (new URL(request.url).host !== new URL(siteOrigin).host) return api(403);
  if (request.method === "GET" || request.method === "HEAD") return api(303, { Location: "/contact/" });
  if (request.method !== "POST") return api(405, { Allow: "GET, HEAD, POST" });
  if (!fromHere(request)) return api(403);

  // Only the page's script names its message. It keeps the page, so it needs the verdict and no markup.
  const id = /^[\da-f-]{36}$/.exec(request.headers.get(mark) ?? "")?.[0];
  const accepted = () => (id ? api(204, { [mark]: id }) : api(303, { Location: sentPage }));
  let typed = nothing;
  // Whatever fails in here, the visitor learns that the message did not go and keeps the words.
  try {
    const sent = await read(request);
    typed = sent.typed;
    if (sent.trapped) return accepted();
    const [problem] = problems(typed);
    if (problem) return id ? api(422, { [mark]: id }) : refused(problem, typed);
    const owner = mail();
    if (owner && !sent.cut) {
      const reply = address(typed.email)!;
      const letter = {
        subject: words("mail.form.subject"),
        text: words("mail.form.body", { name: oneLine(typed.name), email: reply, message: typed.message }),
        reply,
      };
      const message = {
        address: request.headers.get("CF-Connecting-IP") ?? "",
        id: id ?? crypto.randomUUID(),
        words: JSON.stringify(typed),
      };
      if (await post.send(message, () => owner.send(letter), later)) return accepted();
    }
  } catch {
    // Never log the cause: it can hold the visitor's words.
  }
  return id ? api(503, { [mark]: id }) : refused("sending", typed);
}
