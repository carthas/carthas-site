import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { once, EventEmitter } from "node:events";
import {
  Miniflare,
  convertV4MiniflareOptions,
} from "../.tools/wrangler/node_modules/miniflare/dist/src/index.js";
import { buildSync } from "../.tools/wrangler/node_modules/esbuild/lib/main.js";
import { createRequire } from "node:module";
import { createServer, type IncomingMessage } from "node:http";
import type { Frame } from "../chat/generated/message_format.ts";
import { decode } from "../chat/generated/message_format.ts";
import { site } from "../worker/pairing.ts";
import { random, encode, fingerprint, bytes } from "../worker/keys.ts";
import { catalog } from "../worker/agent/provider.ts";
import { catalogBody } from "./provider.ts";
import { hello } from "./store-fixture.ts";

// Use the WebSocket client already pinned by Wrangler: Node's global client
// cannot set a browser Origin or inspect the upgrade response headers.
interface Connection extends EventEmitter {
  readyState: number;
  send(text: string): void;
  close(code?: number): void;
  terminate(): void;
}
const WebSocket: {
  new (url: URL, options: { origin: string; headers: Record<string, string> }): Connection;
  OPEN: number;
  CLOSED: number;
} = createRequire(import.meta.url)("../.tools/wrangler/node_modules/ws");
const script = buildSync({
  entryPoints: ["checks/worker/service.ts"],
  bundle: true,
  format: "esm",
  write: false,
  external: ["cloudflare:workers"],
}).outputFiles[0].text;
const binding = (className: string) => ({ className, useSQLite: true });
export type Provider = (request: Request) => Promise<Response>;
const options = (provider: Provider, bindings: Record<string, string>) => ({
  host: "127.0.0.1",
  port: 0,
  logRequests: false,
  cf: false,
  workers: [
    {
      name: "local",
      script,
      modules: true,
      compatibilityDate: JSON.parse(readFileSync("worker/chat.jsonc", "utf8")).compatibility_date,
      bindings: { SENDER_SECRET: random(), AGENT_KEY: random(), ...bindings },
      // Nothing here can reach a real provider: every outgoing request ends in this function.
      outboundService: provider,
      durableObjects: {
        CHAT: binding("TestChat"),
        OUTSIDE: binding("TestOutside"),
        TEST_CHAT: binding("TestChat"),
        TEST_OUTSIDE: binding("TestOutside"),
      },
    },
  ],
});
export let mf: Miniflare;
const clients = new Set<Connection>();
export async function request<T = unknown>(path: string, body?: unknown): Promise<T> {
  const res = await fetch(
    new URL(path, await mf.ready),
    body ? { method: "POST", body: JSON.stringify(body) } : {},
  );
  assert.equal(res.status, 200, path);
  if (path.startsWith("/api/")) {
    assert.equal(res.headers.get("cache-control"), "no-store");
    assert.equal(res.headers.get("set-cookie"), null);
  }
  return (await res.json()) as T;
}
// Each name counts as another sender, as another internet address would.
const addresses = new Map<string, string>();
function address(sender: string) {
  if (!addresses.has(sender)) addresses.set(sender, `192.0.2.${addresses.size + 1}`);
  return addresses.get(sender)!;
}
export async function connect(role: "phone" | "chat", sender = "first") {
  const url = new URL(`/api/${role}`, await mf.ready);
  url.protocol = "ws:";
  const client = new WebSocket(url, { origin: site, headers: { "CF-Connecting-IP": address(sender) } });
  clients.add(client);
  const queue: Frame[] = [];
  client.on("upgrade", (res: IncomingMessage) => {
    assert.equal(res.headers["cache-control"], "no-store");
    assert.equal(res.headers["set-cookie"], undefined);
  });
  client.on("message", (data: Buffer) => {
    const result = decode(data.toString(), role === "chat" ? "service-to-visitor" : "service-to-phone");
    assert.equal(result.verdict, "ok");
    queue.push(result.frame);
  });
  await once(client, "open");
  return {
    send(frame: unknown) {
      client.send(JSON.stringify(frame));
    },
    async take(wanted = "a frame") {
      while (!queue.length) {
        assert.equal(client.readyState, WebSocket.OPEN, `closed before ${wanted}`);
        try {
          await once(client, "message", { signal: AbortSignal.timeout(5000) });
        } catch (cause) {
          throw Error(`${role} did not receive ${wanted}; state ${client.readyState}`, { cause });
        }
      }
      return queue.shift()!;
    },
    async next<K extends Frame["kind"]>(kind: K) {
      const frame = await this.take(kind);
      assert.equal(frame.kind, kind);
      return frame as Extract<Frame, { kind: K }>;
    },
    idle: () => queue.length === 0,
    close() {
      client.close(1000);
    },
    async closed() {
      if (client.readyState !== WebSocket.CLOSED)
        try {
          await once(client, "close", { signal: AbortSignal.timeout(5000) });
        } catch (cause) {
          throw Error(`${role} did not close`, { cause });
        }
      assert.equal(queue.length, 0, "a closed connection still received a frame");
    },
  };
}
async function identity() {
  return crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, false, ["sign", "verify"]);
}
type CryptoKeyPair = Awaited<ReturnType<typeof identity>>;
const keyBytes = async (keys: CryptoKeyPair) => encode(await crypto.subtle.exportKey("raw", keys.publicKey));
const sign = async (keys: CryptoKeyPair, payload: unknown[]) =>
  encode(
    await crypto.subtle.sign(
      { name: "ECDSA", hash: "SHA-256" },
      keys.privateKey,
      bytes(JSON.stringify(payload)),
    ),
  );
async function candidate(code: string, name: string) {
  const keys = await identity();
  const device = {
    installation: random(),
    signing: await keyBytes(keys),
    alert: await keyBytes(await identity()),
    service: "apple",
    address: random(),
    name,
    app: "1",
  };
  const proof = async (details = device) => {
    const { challenge } = await request<{ challenge: string }>("/api/pair", { challenge: true });
    const signature = await sign(keys, [challenge, site, await fingerprint(code), ...Object.values(details)]);
    return { code, challenge, ...details, signature };
  };
  return { proof, keys, device };
}
export async function pairPhone(
  // ordinary adds two wrong tries for each phone, and five wrong tries lock pairing.
  mode: "ordinary" | "race" | "replacement" | "plain" = "ordinary",
  link?: { code: string; name: string },
) {
  const { code, name } = link ?? { ...(await request<{ code: string }>("/link")), name: "Office" };
  const candidates = await Promise.all(
    Array.from({ length: mode === "race" ? 2 : 1 }, () => candidate(code, name)),
  );
  const attempts = await Promise.all(candidates.map((c) => c.proof()));
  const results = await Promise.all(
    attempts.map((body) => request<{ phone: string; history: string }>("/api/pair", body)),
  );
  const winner = results.findIndex((result) => result.phone);
  assert.ok(winner >= 0, "pairing with fresh proof");
  if (mode === "race") assert.deepEqual(results[1 - winner], { error: "code" });
  const { keys, device, proof } = candidates[winner],
    receipt = results[winner];
  const retry = async () => request("/api/pair", await proof());
  if (mode === "ordinary") {
    assert.deepEqual(await request("/api/pair", attempts[winner]), { error: "code" });
    assert.deepEqual(await request("/api/pair", await proof({ ...device, address: random() })), {
      error: "code",
    });
  }
  assert.deepEqual(await retry(), receipt);
  const login = async (after?: number, restore?: string) => {
    const session = await connect("phone");
    const { random: nonce } = await session.next("challenge");
    const signature = await sign(keys, [nonce, site, receipt.phone]);
    session.send({
      kind: "hello-phone",
      v: 1,
      phone: receipt.phone,
      app: device.app,
      signature,
      history: receipt.history,
      after,
    });
    if (restore === "revoked") {
      await session.closed();
      return;
    }
    const ready = await session.next("ready");
    if (restore === "expired") assert.notEqual(ready.history, receipt.history);
    else assert.equal(ready.history, restore ?? receipt.history);
    const status = await session.next("site-chat");
    return { ...session, ...ready, status };
  };
  return Object.assign(login, { retry, receipt });
}
export async function tab(key: string, after = 0, history?: string, sender?: string) {
  const session = await connect("chat", sender);
  session.send({ ...hello, key, after, history });
  return session;
}

// Stands between the owner command and the service, and sees each call after the service has acted.
type Call = { call: string; pass?: string };
export async function between(seen: (call: Call, status: number) => "answer" | "drop" | "silence") {
  const server = createServer(async (req, res) => {
    let text = "";
    for await (const chunk of req) text += chunk;
    const answer = await fetch(new URL(req.url!, await mf.ready), { method: "POST", body: text });
    assert.equal(answer.headers.get("cache-control"), "no-store");
    const reply = await answer.text();
    const then = seen(JSON.parse(text), answer.status);
    if (then === "answer") res.writeHead(answer.status).end(reply);
    else if (then === "drop") res.destroy();
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address() as { port: number };
  return {
    address: `http://127.0.0.1:${port}`,
    close() {
      server.close();
      server.closeAllConnections();
    },
  };
}

export async function run(
  scenarios: (() => Promise<void>)[],
  bindings: Record<string, string> = {},
  provider: Provider = async (req) =>
    req.url === catalog ? Response.json(catalogBody()) : new Response(null, { status: 503 }),
) {
  for (const scenario of scenarios) {
    mf = new Miniflare(convertV4MiniflareOptions(options(provider, bindings)));
    try {
      await scenario();
    } finally {
      for (const client of clients) client.terminate();
      clients.clear();
      await mf.dispose();
    }
  }
}
