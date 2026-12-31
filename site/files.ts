import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { basename, join, parse } from "node:path";

const files = new Map<string, Buffer>();

function fingerprint(source: string) {
  const data = readFileSync(join("site/assets", source));
  const { dir, name, ext } = parse(source);
  const digest = createHash("sha256").update(data).digest("hex");
  const file = `${basename(dir)}/${name}.${digest}${ext}`;
  files.set(file, data);
  return `/a/${file}`;
}

export const font = fingerprint("fonts/space-grotesk-latin-wght.woff2");
export const icons = {
  tab: fingerprint("generated/exports/favicon.svg"),
  fallback: fingerprint("generated/exports/favicon.ico"),
  touch: fingerprint("generated/exports/apple-touch-icon.png"),
  logo: fingerprint("generated/exports/logo-512.png"),
  share: fingerprint("generated/exports/share.png"),
};
const notice = "fonts/OFL-Space-Grotesk.txt";
files.set(notice, readFileSync("design/assets/" + notice));

export const published: ReadonlyMap<string, Buffer> = files;
