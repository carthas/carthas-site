# The message format, version 1

One format for the site’s script and the chat service (both TypeScript) and the Carthas app (Kotlin).
Each frame is one line of JSON text with a `kind`. The tables hold every kind and field:

- `message-format.csv`: 30 kinds of frame, who sends each, and its fields.
- `message-parts.csv`: what a message, an event, a conversation, a summary and a fact are made of.
- `message-samples.json`: 110 examples with structural verdicts. Check direction, permissions, list limits and field dependencies separately before acting.

## How they stay the same

1. The two tables are the only source. Nobody writes a reader by hand.
2. `../tools/make_message_code.py` writes the reader in TypeScript, with its types, and in Kotlin. The page and the service use the same TypeScript file, so the compiler refuses a field that only one of them knows. The files are committed, and a check fails when one is out of date.
3. Both read the same samples on every change and must give the verdict beside each.
4. The site's repository owns the format. The app's repository copies tables and samples with their commit and checksums.
5. The site's script gets the visitor's kinds only. See the [generation, check and transfer instructions](../../README.md#shared-chat-format).

Use `visitor`, `phone` or `computer` for a request to the service, and `service-to-visitor`, `service-to-phone` or `service-to-computer` for its replies. A `service` row applies to all three reply directions. A direction check is not authentication. The caller still checks the call, access, limits and field dependencies before acting.

## Changing it

This is the first unpublished contract. Ship these fields together before either client opens. After publication:

- A new kind, a new event or a new optional field keeps version 1. A receiver skips a kind or an event it does not know and ignores a field it does not know. Before structural validation of a known events page, discard only entries with a well-formed but unknown event name. Validate the rest, advance over skipped sequence numbers, and never dispatch an unrecognized entry. Missing or malformed names are errors, not extensions.
- Anything else is version 2. The service speaks the old version for 90 days beside the new one. Then it answers `too-old`, and the app says that it needs an update.

## Rules that a table cannot show

- **Length** counts as a browser counts it: most emoji count as 2. Kotlin counts the same way.
- **Refused**: half an emoji, a zero character, raw control characters and text of spaces only.
- **Numbers and times** must be whole values from 0 through 9,007,199,254,740,991 inclusive, tested on the original decimal token before rounding. `12.0` and `120e-1` are 12; `9007199254740991.1` is invalid. The TypeScript reader requires a JSON reviver with `context.source`. If that is unavailable, use the independent visitor form rather than accepting rounded values.
- **Times** are milliseconds since 1970, UTC. The service's clock counts.
- **Phones** get one number that grows over all conversations. Gaps are normal: a deleted conversation leaves one.
- **A visitor** gets a number that grows in their own chat. The number over all chats would tell them how many others write.
- **History** changes with each restore. A phone whose history differs drops its copy and loads again.
- **Ids of messages** are made by the sender. The same id again gets the first answer again.
- **No** field says who is present, typing, or has read something. The opened mark goes to phones only.

## A visitor's deletion

1. Before sending `delete`, save the pending call id with the chat key in the browser. All tabs for that key share the pending request. Check before showing history or sending queued words on open, Back, activation and reconnect; relay changes through same-origin storage events for that chat without including message content. Block chat sends and history replay while pending. Keep the independent form usable. Never infer completion from a pending flag, an empty response, disconnection or a missing key.
2. On visitor deletion the service sends `done(call)` to **every** tab connected to that chat, only after erasure commits. This is the only visitor call acknowledged by `done`. Share that confirmation across tabs for the old key and call id before clearing the pending record. Apply it once per tab, including the requester: retire the old key and pending request. Only where the chat may reopen, show one fresh greeting and follow the deletion focus and speech rules. Ignore duplicates and receipts for a previous chat. Never clear a newer key.
3. Without confirmation after 10 seconds, show only the offline state and keep the request. On reconnect or a later visit send `hello` then the same `delete` immediately, before any other action. Ignore any ordinary greeting, history or queued sends while pending. While the visitor receipt survives, the service returns `done` for a completed request without another deletion event, including when a summary survived. If one tab lost its receipt, the other tab’s confirmed result suffices. If all did, retry until a verified outcome, including the expiry case below.
4. On owner deletion each affected tab instead gets `offline` with `forget: true` **after** commit. Share that outcome for the old key, clear it and any pending visitor request, stay offline without retry and never announce visitor success. Only a fresh visit starts empty. In a form the visitor has not entered, keep the draft and each message this tab never wrote to a connection, in order. Remove any message it wrote, even without an echo: the service may have accepted it. If a visitor deletion was pending, its request covers the queued messages too, so keep only the draft. On an affected tab’s reconnect, replay the retained owner outcome before any history, not a visitor `done`. Ordinary `offline` with `forget: false` confirms nothing.
5. After receipt expiry the service can instead send `refused` with `why: deleted`. Only that refusal for the pending call on its old-key connection certifies [verified absence of messages](chat-service.md#when-the-receipt-is-gone). Share it once for that key and call, retire the old key and request, and stop retrying. It identifies no initiator. An offline form stays open until the next visit. A fresh visit, including one still connecting when verification finishes, can now start empty with a new key. Do not announce earlier history, deletion or the chat’s return. No other refusal or missing response has this effect.

Check the form in **each** tab, including the requester, when applying the result. After any deliberate field entry (even empty) or edit, leave the form, its words, selection and focus alone until reopening. Never substitute a greeting or queue chat-back or deletion speech in that tab. Automatic focus alone does not count. This applies to every outcome above and to delayed or duplicate delivery.

## Delivery and ownership

`hello` resumes with `welcome` then `visitor-events` after the local cursor. Never mix phone event numbers or private fields into this stream. Echo the visitor’s own `welcome.history` on reconnect with `hello.after`. For a fresh load, a different history or a cursor past `last`, send the surviving history from zero and replace the old view rather than appending. The visitor token is scoped to a single chat, never the phone history. Use `welcome.last` as the replay boundary: no old announcements on a new page or a history replacement. During a normal reconnect announce each unseen live change once. Preserve pending deletion first. A visible event’s `message.n` equals its local `n`. A `writing` id shows dots until the whole message, a join, cancellation or offline fallback; never send partial text. Announce only a new committed transition once, using `contact.joined.joined` or `contact.joined.left`. Use the site’s public first name for `{person}`, never a phone or installation name. Never infer who is typing or who will respond.

Serialize transitions per conversation. Authenticate before replaying a receipt. Look up accepted ids before retry; duplicates across calls return the same retained outcome. For an expired deletion receipt use the verification above. Require the current history and ownership generation atomically on Join, Leave and Send. A repeated current Join does not start another generation. Each real transition increments the generation; cancel any unfinished guide turns before publishing Join. Require an active join on Leave and Send, and reject Send at or after `until`. A late job may never cross generations. Reject old history as `too-old`, superseded ownership as `not-joined`. Keep waiting and ownership in snapshots and deltas. Restore surviving ownership outside rollback; pause if uncertain. Answer only pending live turns after Leave. Visitor deletion overrides outstanding work. One confirmed change of state gives one line, even with two phones.

## Order on a phone's connection

1. The service sends `challenge`. The phone signs it, with the service's address and its own id, and sends `hello-phone`.
2. The service sends `ready`, `site-chat`, then `events` in pages of 100 until `more` is no.
3. Later events come one by one in the same frame. `answering` and `site-chat` come whenever they change.
4. A new phone leaves `after` out. It then loads conversations and messages page by page, newest first.
5. After 10 seconds without an answer, the phone treats the connection as cut.

## An alert, before it is encrypted

`v`, `alert` (began, wants-person, waiting, changed, deleted, phone-paired, test), `conversation`, `words` (up to 200 characters, only with began), `n`, `at`, and `test` with a test alert.
It is encrypted for each phone with a fresh key: P-256, HKDF-SHA256, AES-GCM, tied to its conversation. A sealed alert moved to another conversation must not open.
The last alert to an unpaired phone holds the fixed line and one encrypted secret, which the phone returns as its receipt.

## Pairing and the command

These are single requests, not frames.

| Request | Sends | Gets |
| --- | --- | --- |
| `POST /api/pair` | code, installation id, public signing and alert keys, alert service and address, phone name, app version and fresh proof as below | phone id, history, newest number; or `code`, `too-many`, `full` |
| `POST /api/emptied` | phone id, the receipt | done |
| `POST /api/computer` | first a signature over fresh random characters, then the calls of `owner-command.md` with the pass it got | the answer to each |

Manual off stops new conversations only; see `chat-service.md`.

A wrong, expired, replaced or used code gets the same `code` refusal, except for this lost-answer retry (app UC-01.e/l). The phone keeps its original non-exportable signing key, alert key and pending pairing identity through restart. For both first use and retry, obtain a fresh single-use server challenge from the pairing endpoint and prove possession of the signing key over that challenge, the site, the link fingerprint, the installation identity and the full pairing request. Do not put the link in a URL query, log or backup. This is an HTTP exchange, not a new live frame.

Atomically consume the code once and remember its fingerprint, the original expiry, phone id, installation and key bindings, request fingerprint and successful receipt together. Until strictly before issue time plus 10 minutes, only that same installation with the same keys and unchanged request may retrieve that same receipt after fresh proof, even at five phones. Repeating cannot change an alert destination, issue another id, pair twice, send another alert or extend expiry. The receipt does not authenticate a connection; `challenge` still applies. A copied link or public key, changed request, replayed proof, other phone or other key never gets the receipt or access. Rate-limit refusals as before. Invalidate on replacement, unpair, expiry and restore; never revive a consumed link with a rollback. Clear pending phone state after success or expiry. The phone must not sync or export that private key. Test a lost reply, restart, race, replay and all refusals with the service and app before launch.

## Paired search and marks

Use `search-messages(call, history, query, before?, snapshot?)` on the authenticated phone link, never a public endpoint. The first page omits both pagination fields and establishes a consistent history and snapshot number. Later requests require both. Responses carry a cursor exactly when `more` is true. Use `message-matches` only on the original authenticated connection. `before` is an opaque cursor bounded to installation, query, history and snapshot. For safety overfetch the overlap at the newest-2,500 boundary or search all retained messages server-side and deduplicate locally; do not use an approximate age cutoff. During first sync include ranges the phone lacks. `message-matches(call, history, snapshot, hits[], more, before?)` returns up to 25 conversation hits, stable newest first by last message then id. Each has conversation id, most recent matching message id, last message time, and excerpt up to 80 units centered on the match. Fetch missing conversation metadata from the snapshot and messages via load-messages; never persist snippets separately. Advance the scan cursor even on a zero-hit unfinished page. Retry a failed page only with the same active words. Bound work per page, including a sparse no-match scan; never block live messages behind search. Invalidate stale cursors on history changes. Check revocation and deletion on each page. Handle too-old, too-long, rate limits, refused access, timeout, stale history and no signal with an explicit incomplete scope; require update on incompatibility, clear on revoked access and restart on changed history. Suppress logs, caches, query history and analytics at both ends; no query in a URL, alert or backup. Reject unauthorized readers, update common samples, and version changes according to message-format.md. Test hits only in chat 2,501, page overlap, delayed old results, deletion between pages, expired cursor and zero matches during an incomplete sync. Test actual service cost on a large fixture before release; if a page is too expensive, shrink scan batches and keep the visible incomplete state, never silently narrow coverage.

## Search details shared by both sides

All downloaded summaries, names, email, phone, facts and retained messages of the newest 2,500 chats are local once synchronized. Use the approved summary `look` line and per-message normalized comparisons, no secondary full-text index. Normalize in memory on read if a stored normalized message copy would exceed the 50 MB target; measure on both phones with 2,500 × 40 messages and all summaries, then check removal including database journal and temporary storage. Bound reads on a worker so a delete can cancel them. Case-fold, remove combining accents after Unicode decomposition, collapse whitespace and compare number searches by digits; use literal substrings, every typed word within one summary record or one message, never interpret as a query language. Both sides use identical fixtures, including non-Latin text. No unsent drafts or locally discarded messages. List one row per conversation; prefer a matching message over metadata, latest matching message wins. Empty or all-space query restores list. Type to filter; even Return leaves words local. Only Search older messages submits, after the scope line names the service. More pages reuse the same query. Cancel, edit, background lock or unpair cancels in-flight work; no stale results. Drop query on explicit Cancel, process restart, deletion of matching private context or history change. On short returns reestablish local scope; do not transmit a new query by itself. After cut keep completed pages in this session and show what was not checked. Restore availability of the button on reconnect. No “Nothing found” until local evaluation, required summary sync and all applicable message pages have completed. A saved hit remains usable while waiting; live or summary-less results open the matching message, ended results open Summary then Messages at the hit. Retain result anchor on Back. If hit disappeared, resolve deletion instead of displaying cached text.

## Checks shared with the companion

- **Replied reversal (companion UC-07.a/g).** Use the explicit optional `replied: false` only on `as: replied`, with omission meaning set for old senders, and omit `replied_at` when cleared and return the new revision plus the applicable original `reply_by`. Require reader support before enabling clear; do not let an older service silently set the mark again. Repeat by call id, reconcile queued intent against the current version, ignore old echoes and never reopen a deleted chat. Check open → return without sending → clear → reconnect across two phones and a late duplicate; preserve the day, not a new deadline. Keep opened private, independent of waiting or a human reply.
- **Storage and external contact (companion UC-07.c).** Confirm the no-mail fallback and the privacy storage rule together. Never cache contact text, query or result outside the permitted private store. A press on Email or Call may hand the chosen field to the named external app; no demo hand-off. If no mail handler exists, permit automatic copy only where the system guarantees a local, non-syncing, short-lived hand-off compatible with the privacy rule. Otherwise present selectable contact text in place and let the owner choose Copy; never claim a copy or launch that did not happen. Keep the reply mark. Test refusal, cancellation and removal; include both original and normalized message fields in the no-traces, delete, unpair and 50 MB checks. Keep identifiers only in deferred work and OS restoration state.

For `mark`, return any already accepted receipt first. Otherwise compare version and history before committing. An opened chat with no summary uses version zero. A stale version requires resync before another call, not a blind retry. Never mark a nonexistent summary Replied. Deliver a changed summary to all paired phones through `events`.
