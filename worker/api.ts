export function api(status: number, headers?: Record<string, string>, body: string | null = null) {
  const fields = new Headers(headers);
  fields.set("Cache-Control", "no-store");
  fields.set("X-Robots-Tag", "noindex");
  fields.delete("Set-Cookie");
  return new Response(body, { status, headers: fields });
}
