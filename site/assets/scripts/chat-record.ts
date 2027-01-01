import type { VisitorFrame } from "../../../chat/generated/visitor_format.ts";

// Only these two identifiers survive a visit. In particular, drafts, messages and cursors never do.
export type Visit = { key: string; call?: string };
export type Outcome = "visitor" | "owner" | "absent";
const slot = "carthas.chat";
const notice = "carthas.chat.result";

function read(text: string | null): Visit | undefined {
  if (text === null) return;
  const value = JSON.parse(text);
  if (
    typeof value?.key !== "string" ||
    !/^[\w-]{43}$/.test(value.key) ||
    (value.call !== undefined && (typeof value.call !== "string" || !/^[\w-]{1,64}$/.test(value.call)))
  ) {
    throw Error("Unreadable chat record");
  }
  return value;
}

export function current() {
  return read(localStorage.getItem(slot));
}

function replaceVisit(): Visit {
  const bytes = crypto.getRandomValues(new Uint8Array(32));
  const key = btoa(String.fromCharCode(...bytes))
    .slice(0, -1)
    .replaceAll("+", "-")
    .replaceAll("/", "_");
  localStorage.setItem(slot, JSON.stringify({ key }));
  return { key };
}

// Serialize the read and write together: two first visits or two Delete presses must share one id.
export function visit() {
  return navigator.locks.request(slot, () => current() ?? replaceVisit());
}

export function requestDeletion(key: string) {
  return navigator.locks.request(slot, () => {
    const record = current();
    if (record?.key !== key) return;
    if (!record.call) {
      record.call = crypto.randomUUID();
      localStorage.setItem(slot, JSON.stringify(record));
    }
    return record;
  });
}

export function outcome(record: Visit, frame: VisitorFrame): Outcome | undefined {
  if (frame.kind === "offline" && frame.forget) return "owner";
  if (!record.call) return;
  if (frame.kind === "done" && frame.call === record.call) return "visitor";
  if (frame.kind === "refused" && frame.call === record.call && frame.why === "deleted") return "absent";
}

export function retire(key: string, frame: VisitorFrame) {
  return navigator.locks.request(slot, () => {
    const record = current();
    if (record?.key !== key) return;
    const result = outcome(record, frame);
    if (!result) return;
    // Publish before removal. A missing key alone never certifies erasure to another tab.
    const receipt =
      result === "owner"
        ? { kind: "offline", forget: true }
        : result === "visitor"
          ? { kind: "done", call: record.call }
          : { kind: "refused", call: record.call, why: "deleted" };
    localStorage.setItem(notice, JSON.stringify({ key, frame: receipt }));
    localStorage.removeItem(notice);
    // Tabs reopening together must not each allocate a successor in the gap after removal.
    if (result === "owner") localStorage.removeItem(slot);
    else replaceVisit();
    return result;
  });
}

export function follow(
  pending: (record: Visit) => void,
  settled: (key: string, frame: VisitorFrame) => void,
) {
  window.addEventListener("storage", (event) => {
    if (event.storageArea !== localStorage || !event.newValue) return;
    if (event.key === slot) {
      const record = read(event.newValue);
      if (record?.call) pending(record);
    } else if (event.key === notice) {
      const { key, frame } = JSON.parse(event.newValue);
      settled(key, frame);
    }
  });
}
