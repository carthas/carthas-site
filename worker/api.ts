export function api(status: number, headers?: HeadersInit) {
  const fields = new Headers(headers);
  fields.set("Cache-Control", "no-store");
  fields.set("X-Robots-Tag", "noindex");
  fields.delete("Set-Cookie");
  return new Response(null, { status, headers: fields });
}
