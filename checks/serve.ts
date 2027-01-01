// The local chat service for one owner key, with one phone, until its input closes.
import { between, pairPhone, request, run } from "./harness.ts";

await run(
  [
    async () => {
      const { code } = await request<{ code: string }>("/link");
      await pairPhone("plain", { code, name: "Test phone" });
      const calls: string[] = [];
      const line = await between(({ call }, status) => {
        calls.push(`${call} ${status}`);
        return "answer";
      });
      console.log(line.address);
      for await (const _ of process.stdin) continue;
      line.close();
      console.log(calls.join("\n"));
    },
  ],
  { OWNER_KEY: process.argv[2] },
);
