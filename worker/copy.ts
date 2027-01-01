import { same, verify } from "./inventory.ts";
import type { Outside } from "./outside.ts";
import type { Store } from "./rules.ts";
import { words } from "../site/words.ts";

export type CopyRequest =
  | { call: "copy-head" }
  | { call: "copy-decisions"; ids: string[] }
  | { call: "copy-removals"; after: number }
  | { call: "copy-events"; after: number; until: number }
  | { call: "copy-check" };

const index = (value: unknown): value is number => Number.isSafeInteger(value) && (value as number) >= 0;
export function readRequest(body: Record<string, unknown>): CopyRequest | undefined {
  const { call, ids, after, until } = body;
  switch (call) {
    case "copy-head":
    case "copy-check":
      return { call };
    case "copy-decisions":
      if (
        Array.isArray(ids) &&
        ids.length > 0 &&
        ids.length <= 100 &&
        ids.every((id) => typeof id === "string" && /^[A-Za-z0-9_-]{1,64}$/.test(id))
      )
        return { call, ids };
      return;
    case "copy-removals":
      if (index(after)) return { call, after };
      return;
    case "copy-events":
      if (index(after) && index(until) && after < until) return { call, after, until };
  }
}

// A restore can rewind event numbers, but cannot rewind the outside revision.
// In particular an owner can erase a dropped chat with no new event at all.
export async function readCopy(store: Store, outside: DurableObjectStub<Outside>, request: CopyRequest) {
  const head = store.head;
  if (store.pending || !same(head, await outside.start(false))) throw Error("Unsettled inventory");
  const { history, revision } = head;
  const page = { history, revision, last: store.last };
  switch (request.call) {
    case "copy-head":
    case "copy-check":
      return { ...page, at: store.now };
    case "copy-decisions": {
      const ids = request.ids;
      const rows = verify(await outside.decisions(ids), head, ids).map(({ id, survivor }) => {
        const held = store.state(id);
        const scope = survivor?.scope ?? "remove-all";
        if (held && (held.key ? "keep" : "summary-only") !== scope) throw Error("Inventory disagreement");
        // After a restore, home may hold the only summary. No replacement
        // event can reach that copy, so include the non-content cutoff.
        return {
          id,
          scope,
          ...(!held?.chat.summary && survivor?.withdrawn && { withdrawn: survivor.withdrawn }),
        };
      });
      return { ...page, rows };
    }
    case "copy-removals": {
      const { after } = request;
      const result = await outside.removals({ ...head, revision: after });
      if (result.reconcile) return { ...page, after, reconcile: true };
      if (!same(head, result.head)) throw Error("Inventory moved");
      const { rows, more } = result;
      return { ...page, after, reconcile: false, rows, count: rows.length, more };
    }
    case "copy-events": {
      const { after, until } = request;
      const events = store.replay(after).filter((e) => e.n <= until);
      const rows = events.slice(0, 100).map((e) => {
        if (!("conversation" in e)) throw Error("Wrong stream");
        const { n, conversation: id, message, summary } = e;
        if (message) return { n, id, message };
        if (summary) return { n, id, summary };
        return { n };
      });
      return { ...page, after, until, rows, count: rows.length, more: events.length > 100 };
    }
    default:
      return request satisfies never;
  }
}

export type CopyStatus = { at: number; count: number };
export function missedCopy(last?: CopyStatus) {
  const date = new Intl.DateTimeFormat("en-US", {
    timeZone: "America/Los_Angeles",
    weekday: "long",
    month: "long",
    day: "numeric",
  });
  return {
    subject: words("mail.no-copy.subject"),
    text: last ? words("mail.no-copy.body", { day: date.format(last.at) }) : words("mail.no-copy.never"),
  };
}
