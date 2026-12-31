import { readFileSync } from "node:fs";
import { stripTypeScriptTypes } from "node:module";

// The header build and every HTML head must hash and embed the same bytes, including whitespace.
export function themeScript() {
  const source = readFileSync("site/assets/scripts/generated/theme.ts", "utf8");
  const code = stripTypeScriptTypes(source, { mode: "transform" });
  if (/<\/script/i.test(code)) throw new Error("Invalid theme script");
  return code;
}

if (import.meta.main) process.stdout.write(themeScript());
