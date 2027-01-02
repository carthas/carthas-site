// The only sources that reach a page without escaping. Page.astro and Drawing.astro alone may use them.
import type { Screen } from "./elements.ts";
import home from "./assets/generated/home.css?raw";
import work from "./assets/generated/work.css?raw";
import sheet from "./assets/generated/site.css?raw";
import contactSheet from "./assets/generated/contact.css?raw";
import colors from "./assets/generated/theme-color.html?raw";
import mark from "./assets/generated/logo/mark.svg?raw";
import name from "./assets/generated/logo/name.svg?raw";
import moon from "./assets/generated/icons/moon.svg?raw";
import sun from "./assets/generated/icons/sun.svg?raw";
import pause from "./assets/generated/icons/pause.svg?raw";
import play from "./assets/generated/icons/resume.svg?raw";
import hall from "./assets/generated/pictures/hall-silk-still.svg?raw";
import silk from "./assets/generated/pictures/silk-about.svg?raw";
import reader from "./assets/generated/pictures/diagram-lesswrong-reader.svg?raw";
import readerTall from "./assets/generated/pictures/diagram-lesswrong-reader-tall.svg?raw";
import { font, icons } from "./files.ts";
export { chatScript } from "./form-script.ts";
import { formScript } from "./form-script.ts";
import { link, siteOrigin } from "./link.ts";
import { themeScript } from "./theme.ts";

function stylesheet(source: string) {
  if (/<\/style/i.test(source)) throw new Error("Invalid generated sheet");
  return source.replace(/^\/\*[^]*?\*\/\s*/, "").trim();
}

const common = stylesheet(sheet).replace("/fonts/space-grotesk-latin-wght.woff2", font);
if (!common.includes(font)) throw new Error("Missing font");
const extra: Partial<Record<Screen, string>> = {
  contact: contactSheet,
  "contact-failed": contactSheet,
  home,
  work,
  "case-study": work,
  "project-preview": work,
  services: work,
  about: work,
};

export function styles(screen: Screen) {
  const page = extra[screen];
  return page ? [common, stylesheet(page)] : [common];
}

export const theme = themeScript();
export const form = formScript;

export const themeColors = [...colors.matchAll(/<meta name="theme-color" media="([^"]+)" content="([^"]+)">/g)]
  .map(([, media, content]) => ({ media, content }));
if (themeColors.length !== 2) throw new Error("Missing theme colors");

export const organization = JSON.stringify({
  "@context": "https://schema.org", "@type": "Organization",
  url: siteOrigin + "/", logo: link(siteOrigin + icons.logo),
});

const artwork = { mark, name, moon, sun, pause, play, hall, silk };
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
