// AC-app-129: stands in for the Swift helper. A software key replaces the
// security chip, and files beside it replace the owner at the prompt.
import { appendFileSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { bytes, encode } from "../worker/keys.ts";

const [word, key, reason] = process.argv.slice(2);
const curve = { name: "ECDSA", namedCurve: "P-256" };
if (word === "public") {
  const { kty, crv, x, y } = JSON.parse(readFileSync(key, "utf8"));
  const open = await crypto.subtle.importKey("jwk", { kty, crv, x, y }, curve, true, ["verify"]);
  console.log(encode(await crypto.subtle.exportKey("raw", open)));
  process.exit();
}
if (word === "create") {
  const { privateKey } = await crypto.subtle.generateKey(curve, true, ["sign", "verify"]);
  writeFileSync(key, JSON.stringify(await crypto.subtle.exportKey("jwk", privateKey)));
  process.exit();
}
if (word !== "sign") process.exit(1);
appendFileSync(`${key}.asked`, `${reason}\n`);
try {
  rmSync(`${key}.refuse`);
  process.exit(1);
} catch {
  const ecdsa = { ...curve, hash: "SHA-256" };
  const jwk = JSON.parse(readFileSync(key, "utf8"));
  const signer = await crypto.subtle.importKey("jwk", jwk, ecdsa, false, ["sign"]);
  console.log(encode(await crypto.subtle.sign(ecdsa, signer, bytes(readFileSync(0, "utf8")))));
}
