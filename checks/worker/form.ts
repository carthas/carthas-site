// The shipped Worker with a mail service that a test can make fail. Only the local runtime opens it.
import site from "../../worker/index.ts";
import type { Mail } from "../../worker/owner.ts";
import { ownerMail } from "../../worker/owner.ts";

type Env = Parameters<typeof site.fetch>[1];
type Control = { mail: "accepts" | "refuses" | "stalls" | "breaks"; sender: string; round: number };
type Letter = Parameters<NonNullable<Env["MAIL"]>["send"]>[0];

let control: Control = { mail: "accepts", sender: "192.0.2.1", round: 0 };
let inbox: Letter[] = [];
let posts = 0;

export default {
  async fetch(request: Request, env: Env, context: ExecutionContext): Promise<Response> {
    const { round } = control;
    const MAIL = {
      async send(letter: Letter) {
        if (control.mail === "refuses") throw Error("E_TEST");
        if (control.mail === "stalls") await new Promise((resolve) => setTimeout(resolve, 9000));
        // Cloudflare's own local service checks the letter first.
        await env.MAIL!.send(letter);
        // A stalled letter can arrive when the next test already runs, and is not its mail.
        if (round === control.round) inbox.push(letter);
      },
    };
    switch (new URL(request.url).pathname) {
      case "/test/control":
        control = await request.json<Control>();
        [inbox, posts] = [[], 0];
        return new Response();
      case "/test/inbox":
        return Response.json({ inbox, posts });
      case "/test/mail":
        await ownerMail({ ...env, MAIL })!.send(await request.json<Mail>());
        return new Response();
    }
    if (request.method === "POST") posts++;
    const headers = new Headers(request.headers);
    headers.set("CF-Connecting-IP", control.sender);
    const bindings = { ...env, MAIL };
    if (control.mail === "breaks")
      Object.defineProperty(bindings, "MAIL", {
        get() {
          throw Error("private-mail-marker");
        },
      });
    return site.fetch(new Request(request, { headers }), bindings, context);
  },
};
