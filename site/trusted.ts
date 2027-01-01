// The only sources that reach a page without escaping. Page.astro and Drawing.astro alone may use them.
import sheet from "./assets/generated/site.css?raw";
import colors from "./assets/generated/theme-color.html?raw";
import mark from "./assets/generated/logo/mark.svg?raw";
import name from "./assets/generated/logo/name.svg?raw";
import moon from "./assets/generated/icons/moon.svg?raw";
import sun from "./assets/generated/icons/sun.svg?raw";
import pause from "./assets/generated/icons/pause.svg?raw";
import play from "./assets/generated/icons/resume.svg?raw";
import silk from "./assets/generated/pictures/silk-about.svg?raw";
import reader from "./assets/generated/pictures/diagram-lesswrong-reader.svg?raw";
import readerTall from "./assets/generated/pictures/diagram-lesswrong-reader-tall.svg?raw";
import { font, icons } from "./files.ts";
import { link, siteOrigin } from "./link.ts";
import { themeScript } from "./theme.ts";

export const styles = sheet
  .replace(/^\/\*[^]*?\*\/\s*/, "").trim()
  .replace("/fonts/space-grotesk-latin-wght.woff2", font);
if (/<\/style/i.test(styles) || !styles.includes(font)) throw new Error("Invalid generated sheet");

export const theme = themeScript();

export const themeColors = [...colors.matchAll(/<meta name="theme-color" media="([^"]+)" content="([^"]+)">/g)]
  .map(([, media, content]) => ({ media, content }));
if (themeColors.length !== 2) throw new Error("Missing theme colors");

export const organization = JSON.stringify({
  "@context": "https://schema.org", "@type": "Organization",
  url: siteOrigin + "/", logo: link(siteOrigin + icons.logo),
});

const artwork = { mark, name, moon, sun, pause, play, silk };
const diagrams = new Map([
  ["diagram-lesswrong-reader", reader],
  ["diagram-lesswrong-reader-tall", readerTall],
]);
export type Drawing = keyof typeof artwork | `diagram-${string}`;

export function drawing(id: Drawing, className: string = id) {
  const source = id in artwork ? artwork[id as keyof typeof artwork] : diagrams.get(id);
  if (!source) throw new Error(`Unknown drawing: ${id}`);
  return source.trim().replace("<svg ", `<svg class="${className}" aria-hidden="true" `);
}
