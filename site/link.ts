export const siteOrigin = "https://carthas.com";

// Astro escapes an attribute but accepts any address, including a script one.
export function link(value: string) {
  if (!/^(?:\/(?!\/)|#|https:\/\/|mailto:)/.test(value) || /[\s\\\p{Cc}]/u.test(value)) {
    throw new TypeError("Unsupported link");
  }
  new URL(value, siteOrigin);
  return value;
}
