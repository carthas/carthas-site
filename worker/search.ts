import type {
  Hit,
  Message,
  MessageMatchesFrame,
  SearchMessagesFrame,
} from "../chat/generated/message_format.ts";
import { fingerprint, first, minute, serial } from "./keys.ts";
import { denied, type Store } from "./rules.ts";

// This state travels only with the original authenticated socket. There is no
// stored query, excerpt or list of hits to invalidate when a chat disappears.
type Cursor = {
  token: string;
  binding: string;
  until: number;
  snapshot: number;
  after?: string;
  scan?: { id: string; last: number; before: number };
};
// Default Unicode folding preserves dotless i and uses uppercase Cherokee.
// Lower first so ẞ expands like ß; isolate scalars to avoid contextual final sigma.
function caseFold(c: string) {
  if (c === "ı") return c;
  if (/\p{Script=Cherokee}/u.test(c)) return c.toUpperCase();
  return c.toLowerCase().toUpperCase().toLowerCase();
}
const fold = (s: string) =>
  Array.from(s, caseFold).join("").normalize("NFD").replace(/\p{M}/gu, "").replace(/\s+/gu, " ").trim();

function excerpt(text: unknown, words: string[]) {
  // Array.from can silently treat an unreadable stored object as empty text.
  if (typeof text !== "string") throw Error("Unreadable message");
  const normalized = fold(text);
  let firstMatch = Infinity;
  for (const word of words) {
    let index = normalized.indexOf(word);
    if (index < 0 && /^[\d()+.-]+$/.test(word) && /\d/.test(word)) {
      const digits = normalized.replace(/\D/g, "").indexOf(word.replace(/\D/g, ""));
      if (digits >= 0) index = [...normalized.matchAll(/\d/g)][digits].index;
    }
    if (index < 0) return;
    firstMatch = Math.min(firstMatch, index);
  }
  if (!Number.isFinite(firstMatch)) return;
  let left = 0,
    right = text.length;
  while (left < right) {
    const mid = Math.floor((left + right) / 2);
    if (fold(text.slice(0, mid)).length > firstMatch) right = mid;
    else left = mid + 1;
  }
  let from = Math.max(0, Math.min(left - 41, text.length - 80));
  if (/[\udc00-\udfff]/.test(text[from])) ++from;
  return text.slice(from, from + 80).replace(/[\ud800-\udbff]$/, "");
}

export type SearchState = {
  call: string;
  request: string;
  start: Cursor;
  next?: Cursor;
};

// Recompute a lost page against surviving records at the original snapshot.
// Caching the response would resurrect excerpts after a deletion.
export async function page(
  store: Store,
  phone: string,
  f: SearchMessagesFrame,
  last?: SearchState,
  currentHistory = store.head.history,
) {
  const { history, call, query } = f;
  const refused = () => ({ frame: denied(call, "too-old"), state: last });
  if (!store.phone(phone)) return { frame: denied(call, "code"), state: undefined };
  if (history !== currentHistory) return refused();
  const binding = await fingerprint(JSON.stringify([phone, history, query]));
  const request = await fingerprint(JSON.stringify([binding, f.before, f.snapshot]));
  const retry = last?.call === call;
  const continuing = f.before !== undefined || f.snapshot !== undefined;
  if (retry && last.request !== request) return refused();
  const start = retry
    ? last.start
    : continuing
      ? last?.next
      : { binding, snapshot: store.last, token: store.operation, until: store.now + 10 * minute };
  if (
    !start ||
    start.binding !== binding ||
    store.now >= start.until ||
    (continuing && (start.token !== f.before || start.snapshot !== f.snapshot))
  )
    return refused();
  const cursor: Cursor = { ...start, token: retry ? (last.next?.token ?? store.operation) : store.operation };
  const hits: Hit[] = [],
    words = fold(query).split(" ").filter(Boolean);
  const { snapshot } = cursor;
  let more = true;
  // The immutable index has one entry per message. Only the newest entry at
  // the snapshot may start a scan, even if a later send moves the live chat.
  for (let work = 0; work < 50 && hits.length < 25; ++work) {
    if (!cursor.scan) {
      const row = first(
        store.kv.list<{ id: string; n: number }>({ prefix: "search/", startAfter: cursor.after, limit: 1 }),
      );
      if (!row) {
        more = false;
        break;
      }
      cursor.after = row[0];
      const { id, n } = row[1];
      if (n > snapshot) continue;
      const prefix = `detail/${id}/message/`;
      const latest = first(
        store.kv.list<Message>({ prefix, reverse: true, end: prefix + serial(snapshot + 1), limit: 1 }),
      );
      if (latest?.[1].n !== n) continue;
      cursor.scan = { id, last: latest[1].at, before: n + 1 };
    }
    const { id, last, before } = cursor.scan;
    const prefix = `detail/${id}/message/`;
    const m = first(
      store.kv.list<Message>({ prefix, reverse: true, end: prefix + serial(before), limit: 1 }),
    )?.[1];
    if (!m) {
      delete cursor.scan;
      continue;
    }
    const snippet = excerpt(m.text, words);
    if (!snippet) {
      cursor.scan = { id, last, before: m.n };
      continue;
    }
    hits.push({ conversation: id, message_id: m.id, last_message_at: last, excerpt: snippet });
    delete cursor.scan;
  }
  return {
    frame: {
      kind: "message-matches",
      call,
      history,
      snapshot,
      hits,
      more,
      ...(more ? { before: cursor.token } : {}),
    } satisfies MessageMatchesFrame,
    state: { call, request, start, next: more ? cursor : undefined },
  };
}
