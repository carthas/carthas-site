// AC-app-129: stands in for the Swift helper. A software key replaces the
// security chip, and files beside it replace the owner at the prompt.
import { appendFileSync, readFileSync, rmSync } from "node:fs";
import { bytes, encode } from "../worker/keys.ts";

const [word, key, reason] = process.argv.slice(2);
if (word !== "sign") process.exit(1);
appendFileSync(`${key}.asked`, `${reason}\n`);
try {
  rmSync(`${key}.refuse`);
  process.exit(1);
} catch {
  const ecdsa = { name: "ECDSA", namedCurve: "P-256", hash: "SHA-256" };
  const jwk = JSON.parse(readFileSync(key, "utf8"));
  const signer = await crypto.subtle.importKey("jwk", jwk, ecdsa, false, ["sign"]);
  console.log(encode(await crypto.subtle.sign(ecdsa, signer, bytes(readFileSync(0, "utf8")))));
}
