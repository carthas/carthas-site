// UC-15/16: bridge Playwright's intercepted visitor frames to the existing isolated service.
import assert from "node:assert/strict";
import { createInterface } from "node:readline";
import { connect, pairPhone, request, run } from "./harness.ts";
import type { Mail } from "../worker/owner.ts";
import type { VisitorFrame } from "../chat/generated/visitor_format.ts";

async function journey() {
  await request("/enable");
  const login = await pairPhone();
  await request("/snapshot");
  let chat: Awaited<ReturnType<typeof connect>>;
  let history: string | undefined;
  let dropped: string | undefined;
  let original: string | undefined;
  let reconnect: VisitorFrame | undefined;
  const lines = createInterface({ input: process.stdin });
  for await (const line of lines) {
    const frame = JSON.parse(line) as VisitorFrame | "letters" | "restore" | "remove";
    switch (frame) {
      case "letters": {
        let letters: Mail[] = [];
        const end = Date.now() + 5000;
        while (letters.length < 2 && Date.now() < end) letters = await request<Mail[]>("/letters");
        console.log(JSON.stringify(letters));
        continue;
      }
      case "restore": {
        const phone = await login(0);
        assert.ok(phone);
        dropped = (await phone.next("events")).events[0].conversation;
        history = await request<string>("/rollback");
        assert.ok(history);
        console.log(true);
        continue;
      }
      case "remove": {
        assert.ok(dropped);
        const phone = await login(undefined, history);
        assert.ok(phone);
        phone.send({ kind: "delete-conversation", conversation: dropped, call: "remove" });
        console.log(JSON.stringify(await phone.next("done")));
        continue;
      }
    }
    if (frame.kind === "hello") {
      chat = await connect("chat");
      // Forward both requests before reading: the service closes on a restore-dropped hello.
      original ??= frame.key;
      if (dropped && frame.key === original) {
        reconnect = frame;
        console.log("[]");
        continue;
      }
    }
    if (reconnect) {
      assert.equal(frame.kind, "delete");
      chat!.send(reconnect);
      reconnect = undefined;
    }
    chat!.send(frame);
    const replies = [await chat!.take()];
    if (frame.kind === "hello" && replies[0].kind === "welcome" && replies[0].last > frame.after) {
      replies.push(await chat!.next("visitor-events"));
    } else if (replies[0].kind === "visitor-events") {
      replies.push(await chat!.next("writing"), await chat!.next("visitor-events"));
    }
    console.log(JSON.stringify(replies));
  }
}

await run([journey], { GUIDE: "1" });
