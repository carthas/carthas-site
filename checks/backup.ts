// The local service and an independent owner for the Python copy journeys (AC-app-116/137).
import assert from "node:assert/strict";
import { createInterface } from "node:readline";
import { bytes, encode, random } from "../worker/keys.ts";
import { site } from "../worker/pairing.ts";
import { mf, request, run, tab } from "./harness.ts";
import { reply, summary, visitor } from "./store-fixture.ts";

const owner = await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, false, [
  "sign",
  "verify",
]);
const ownerKey = encode(await crypto.subtle.exportKey("raw", owner.publicKey));
async function command<T>(call: string, args = {}) {
  const { challenge } = await request<{ challenge: string }>("/api/computer", { call: "challenge" });
  const signature = encode(
    await crypto.subtle.sign(
      { name: "ECDSA", hash: "SHA-256" },
      owner.privateKey,
      bytes(JSON.stringify([challenge, site, "computer"])),
    ),
  );
  const { pass } = await request<{ pass: string }>("/api/computer", { call: "open", challenge, signature });
  return request<T>("/api/computer", { call, pass, ...args });
}
const visitors = new Map<string, Awaited<ReturnType<typeof tab>>>();
const summarize = (id: string) => request<boolean>("/summary", { id, value: summary });
async function operate({
  action,
  id,
  key,
  offset,
  fail,
}: {
  action: string;
  id: string;
  key: string;
  offset: number;
  fail: boolean;
}) {
  switch (action) {
    case "allow":
      await command("allow-copies", { key });
      return true;
    case "status":
      return (await command<{ last?: { at: number; count: number } }>("copies")).last ?? null;
    case "summarize":
      return summarize(id);
    case "unsummarized":
    case "chat": {
      const page = await tab(random());
      await page.next("welcome");
      page.send(visitor);
      await page.next("visitor-events");
      const { conversations } = await command<{ conversations: { id: string }[] }>("chats");
      const newest = conversations[0].id;
      visitors.set(newest, page);
      if (action === "chat") assert.equal(await summarize(newest), true);
      return newest;
    }
    case "visitor": {
      const page = visitors.get(id)!;
      page.send({ kind: "delete", call: "remove" });
      await page.next("done");
      return true;
    }
    case "owner":
      return (await command<{ deleted: boolean }>("delete", { id })).deleted;
    case "dropped":
      return (await command<{ dropped: boolean }>("chat", { id })).dropped;
    case "answer":
      assert.deepEqual(await request("/answer", { id, text: reply }), [true, false]);
      await visitors.get(id)?.next("visitor-events");
      return true;
    case "many":
      return request("/populate", { key: random(), visitor, ended: 85 });
    case "snapshot":
      return request("/snapshot");
    case "restore":
      return !!(await request("/rollback"));
    case "expire":
      await request("/expire");
      return request("/expire-deletions");
    case "agent":
      return request("/copy-agent");
    case "alarm":
      return request("/copy-warning", { offset, fail });
    default:
      throw Error("Unknown backup check");
  }
}
await run(
  [
    async () => {
      await request("/enable");
      console.log((await mf.ready).host);
      for await (const line of createInterface({ input: process.stdin })) {
        console.log(JSON.stringify(await operate(JSON.parse(line))));
      }
    },
  ],
  { OWNER_KEY: ownerKey, OWNER_ADDRESS: "owner@example.com" },
);
