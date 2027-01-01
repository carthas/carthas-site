import { createHash } from "node:crypto";
import { themeScript } from "./theme.ts";

function hash(bytes: string) {
  return `'sha256-${createHash("sha256").update(bytes).digest("base64")}'`;
}

// Only the common head is executable at this stage. Never grant a new permission
// just because a template added a script: the gate checks independent build bytes.
export function headers(html: string, documents: string[]) {
  const styles = new Set(documents.flatMap(page =>
    Array.from(page.matchAll(/<style>([^]*?)<\/style>/g), match => hash(match[1]!))));
  const theme = html.match(/<script>([^]*?)<\/script>/)?.[1];
  if (!styles.size) throw new Error("Missing inline stylesheet");
  if (!theme || theme !== themeScript()) throw new Error("Unexpected inline script");
  const policy = [
    "default-src 'none'", "base-uri 'none'", "object-src 'none'", "frame-ancestors 'none'",
    "form-action 'self'", "img-src 'self'", "font-src 'self'", "connect-src 'self'", "worker-src 'none'",
    `style-src ${[...styles].sort().join(" ")}`, `script-src ${hash(theme)}`,
  ];
  return [
    "/*", `  Content-Security-Policy: ${policy.join("; ")}`,
    "  X-Content-Type-Options: nosniff", "  Referrer-Policy: no-referrer",
    "/a/*", "  Cache-Control: public, max-age=31536000, immutable",
    "https://:version.:subdomain.workers.dev/*", "  X-Robots-Tag: noindex",
    "/.well-known/apple-app-site-association", "  Content-Type: application/json",
    "/.well-known/assetlinks.json", "  Content-Type: application/json", "",
  ].join("\n");
}
