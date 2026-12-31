// The only sources that reach a page without escaping. Page.astro and Drawing.astro alone may use them.
import sheet from "./assets/generated/site.css?raw";
import colors from "./assets/generated/theme-color.html?raw";
import mark from "./assets/generated/logo/mark.svg?raw";
import name from "./assets/generated/logo/name.svg?raw";
import moon from "./assets/generated/icons/moon.svg?raw";
import sun from "./assets/generated/icons/sun.svg?raw";
import pause from "./assets/generated/icons/pause.svg?raw";
import play from "./assets/generated/icons/resume.svg?raw";
import { font, icons } from "./files.ts";
import { link, siteOrigin } from "./link.ts";
import { themeScript } from "./theme.ts";

const css = sheet
  .replace(/^\/\*[^]*?\*\/\s*/, "").trim()
  .replace("/fonts/space-grotesk-latin-wght.woff2", font);
if (/<\/style/i.test(css) || !css.includes(font)) throw new Error("Invalid generated sheet");
// Keep the switch in its final position even before the brand and navigation slots are filled.
export const styles = css + ".top-bar>.round-button:only-child{margin-left:auto}";

export const theme = themeScript();

export const themeColors = [...colors.matchAll(/<meta name="theme-color" media="([^"]+)" content="([^"]+)">/g)]
  .map(([, media, content]) => ({ media, content }));
if (themeColors.length !== 2) throw new Error("Missing theme colors");

export const organization = JSON.stringify({
  "@context": "https://schema.org", "@type": "Organization",
  url: siteOrigin + "/", logo: link(siteOrigin + icons.logo),
});

const artwork = { mark, name, moon, sun, pause, play };
export type Drawing = keyof typeof artwork;

export function drawing(id: Drawing) {
  return artwork[id].trim().replace("<svg ", `<svg class="${id}" aria-hidden="true" `);
}
