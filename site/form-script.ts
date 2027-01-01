import { rolldown } from "rolldown";

// One inline script with the field rules in it, so that Contact loads nothing more to send a message.
const bundle = await rolldown({ input: "site/assets/scripts/contact.ts", tsconfig: false });
const { output: [chunk] } = await bundle.generate({ format: "iife", comments: false });
await bundle.close();
export const formScript = chunk.code;
if (/<\/script/i.test(formScript)) throw new Error("Invalid form script");

if (import.meta.main) process.stdout.write(formScript);
