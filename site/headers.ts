import { createHash } from "node:crypto";
import { siteOrigin } from "./link.ts";

const rules = "/speculation-rules.json";

function hash(bytes: string) {
  return `'sha256-${createHash("sha256").update(bytes).digest("base64")}'`;
}

function styles(html: string) {
  return Array.from(html.matchAll(/<style>([^]*?)<\/style>/g), match => hash(match[1]!));
}

// WebKit holds the prerender rules to script-src. Name that one file: 'self' would let any file of the site run.
// The address is the published one, so WebKit refuses the rules on a preview or local host.
// Hash only what the site means to run. Never grant a new permission just because
// a template added a script: the gate checks independent build bytes.
export function policy(html: string, approved: readonly string[], sheets = styles(html)) {
  const scripts = Array.from(html.matchAll(/<script>([^]*?)<\/script>/g), match => match[1]!);
  if (!sheets.length) throw new Error("Missing inline stylesheet");
  if (!scripts.length || scripts.some(script => !approved.includes(script))) throw new Error("Unexpected inline script");
  return [
    "default-src 'none'", "base-uri 'none'", "object-src 'none'", "frame-ancestors 'none'",
    "form-action 'self'", "img-src 'self'", "font-src 'self'", "connect-src 'self'", "worker-src 'none'",
    `style-src ${sheets.join(" ")}`, `script-src ${scripts.map(hash).join(" ")} ${siteOrigin}${rules}`,
  ].join("; ");
}

export function headers(pages: ReadonlyMap<string, string>, approved: readonly string[]) {
  // Keep the common policy for static pages. The form's stylesheet and script belong to Contact alone.
  const contact = "/contact/";
  const shared = new Set([...pages].flatMap(([path, html]) => path === contact ? [] : styles(html)));
  const sheets = [...shared].sort();
  const policies = [...pages].map(([path, html]) =>
    [path, policy(html, approved, path === contact ? undefined : sheets)] as const);
  const common = policies.find(([path]) => path === "/")?.[1];
  if (!common) throw new Error("Missing front page");
  return [
    "/*", `  Content-Security-Policy: ${common}`,
    "  X-Content-Type-Options: nosniff", "  Referrer-Policy: no-referrer",
    '  Speculation-Rules: "' + rules + '"',
    // Every rule that matches applies, and a browser enforces two policies together. So take the common one off first.
    ...policies.filter(([, own]) => own !== common).flatMap(([path, own]) =>
      [path, "  ! Content-Security-Policy", `  Content-Security-Policy: ${own}`]),
    rules, "  Content-Type: application/speculationrules+json",
    "/a/*", "  Cache-Control: public, max-age=31536000, immutable",
    "https://:version.:subdomain.workers.dev/*", "  X-Robots-Tag: noindex",
    "/.well-known/apple-app-site-association", "  Content-Type: application/json",
    "/.well-known/assetlinks.json", "  Content-Type: application/json", "",
  ].join("\n");
}
