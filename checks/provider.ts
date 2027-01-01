import listed from "./catalog.json" with { type: "json" };

// AC-app-134: a five-dollar workspace with the documented fee, in billionths of a dollar.
export const prepaid = { paid: 5_540_000_000, credit: 5_000_000_000, balance: 5_000_000_000 };

// The row is what the provider's public list answered on 31 December 2026. The
// reply follows the fields its documentation names for a paid chat request.
export const catalogBody = (change: object = {}) => ({ object: "list", data: [{ ...listed, ...change }] });

export function completion(content: string, input = 1480, output = 40) {
  const cost = (input * 0.12 + output * 0.48) / 1e6;
  return {
    id: "chatcmpl-1",
    object: "chat.completion",
    created: 1798761276,
    model: listed.id,
    choices: [{ index: 0, message: { role: "assistant", content } as object, finish_reason: "stop" }],
    usage: {
      prompt_tokens: input,
      completion_tokens: output,
      total_tokens: input + output,
      cost,
      opencode: {
        billing_source: "balance",
        list_cost: cost,
        estimated: false,
        tokens: { input, output, reasoning: 0, cache_read: 0, cache_write_5m: 0, cache_write_1h: 0 },
      },
    },
  };
}
