import { rolldown } from "rolldown";

// Separate hashes keep the form independent of the chat and its wire reader.
async function inline(name: string) {
  const bundle = await rolldown({ input: `site/assets/scripts/${name}.ts`, tsconfig: false });
  try {
    const {
      output: [chunk],
    } = await bundle.generate({ format: "iife", comments: false });
    if (/<\/script/i.test(chunk.code)) throw new Error(`Invalid ${name} script`);
    return chunk.code;
  } finally {
    await bundle.close();
  }
}

export const formScript = await inline("contact");
const chat = process.env.CARTHAS_CHAT === "enabled" || (import.meta.main && process.argv[2] === "chat");
export const chatScript = chat ? await inline("chat") : "";
if (import.meta.main) process.stdout.write(process.argv[2] === "chat" ? chatScript : formScript);
