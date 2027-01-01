# The chat service, the form and the AI agent

One Worker on Cloudflare's free plan serves the site, the form and the chat. Everything behind the pages is TypeScript, like the chat's part in the page. The command, the copy job, the checks and the small build tools are Python.
The order check is TypeScript. Apply `launch.md` before enabling model requests. Keep chats and summaries until deleted, never remove by age.
Numbers marked "measured" come from a local trial on December 29, 2026. Cloudflare's own machines were not tried.

## Parts

| Part | Does | Keeps |
| --- | --- | --- |
| Front program | Answers `/api/*`: checks the address the page came from, counts, runs the form, passes chat connections on. Everything else is a plain file and never reaches it | Nothing |
| Chat store (a Durable Object named `chat`) | Holds every connection, conversation and summary; asks the AI agent; sends alerts and chat mail except the missed-copy warning; runs the chat clocks | Conversations, summaries, paired phones, references to reservations |
| Outside list (a second Durable Object named `outside`) | Says which conversations were deleted and which phones were unpaired; sends the missed-copy warning | Current inventory of surviving conversations and summaries, with last ownership transition outside recovery; deletion and revocation ids and times, with the name of an unpaired or dropped phone, for 60 days; challenges and separate passes for the owner's Mac and home storage for 10 minutes; the home public key and its grant, stable copy source, last copy time and count, and next warning deadline; separately, non-content budget counters outside chat recovery (see below) |
| Copy job on home storage | Fetches what is new each night, and removes what was deleted | A folder with one file for each conversation |
| Command on the owner's Mac | Pairs and unpairs phones, reads and deletes chats, takes the chat offline, restores | No chats. One key in the Mac's security chip |

The chat store writes with the key-value calls of its built-in storage. No SQL is written.

## The code

- It lies in `worker/`, the folder that the approved package structure gives the Worker.
- One file holds the rules and names nothing of Cloudflare. So the order check runs it directly, without a server.
- The chat adds no npm packages of its own. `wrangler types` writes the types of Cloudflare's runtime, and the root `package-lock.json` pins the TypeScript compiler. Tried with the trial's code: strict checks pass, and the build is 7 KB compressed.
- The compiler runs on every change with strict checks. Each switch over kinds of message must name every kind, or the build stops.
- The checks from outside stay in Python with pytest. They start the service locally and talk to it as a page or a phone does, as the trial's programs did.

## Addresses

| Address | Who calls it |
| --- | --- |
| `POST /api/contact` | The form, with and without its script |
| `/api/chat` (live connection) | The chat on Contact. Only pages of the site itself may open it |
| `/api/phone` (live connection) | Paired phones |
| `POST /api/pair`, `POST /api/emptied` | A phone that pairs, and one that says it is empty |
| `POST /api/computer` | The command and the copy job |
| `GET /api/health` | The daily check: says whether the chat is open, and nothing else |
| `/.well-known/apple-app-site-association`, `/.well-known/assetlinks.json` | Plain files. They let `/pair/` and `/conversations/` links open the app |

A pairing link is `https://carthas.com/pair/#<code>`. A browser never sends what stands after `#`, so the code reaches no server's list of requests.
Every answer under `/api/` carries `Cache-Control: no-store` and sets no cookie.

## Limits against spam and abuse

| What | Limit | Then |
| --- | --- | --- |
| Requests to `/api/` from one sender | 20 in 10 seconds, by the one free rule of Cloudflare's firewall | Blocked for 10 seconds before the program starts |
| New chats from one sender | 3 an hour, 10 a day | The chat is offline for them |
| New chats in all | 20 at once, 60 a day | Offline until one ends, or until tomorrow |
| Messages in one chat | 12 a minute, 4,000 characters each | Sent again quietly, then offline |
| Events visible to the visitor (messages, joins and departures) | 200 across the life of a chat | Refuse new visitor messages at this count unless a person has joined. Retries of accepted messages still get their receipt |
| Answers of the AI agent in one chat | 40 a day | Offline for that visitor until tomorrow |
| Go usage at list price for one chat across its life | $0.05 | No more AI in that chat; the form stays |
| Go usage at list price for one sender a day | $0.10 | Offline for that sender until tomorrow |
| Go usage at list price in one day | $0.40 | Offline until tomorrow |
| Go usage at list price in one month | Approved site share, limited by the remaining shared allowance. Keep the final tenth of the site share for finishes only | No new chat may use the final tenth. At the hard limit stop AI until both calendars and the Go limits allow it. Phones still work |
| Form messages from one sender | 5 an hour | The native failure page offers email. With scripts on, keep the form and show the failure in place |
| Form messages in all | 50 a day | The same |
| Wrong pairing codes from one sender | 5 in 10 minutes | Wait 10 minutes. Counted for each sender, so nobody can lock the owner out |
| A new connection without a greeting | 10 seconds | Closed. An established idle connection sleeps without disconnecting |

A sender is counted by a scrambled form of the internet address, made with a key that changes each day. It is deleted after 24 hours. For newer addresses (IPv6) the first half counts.
The strict traffic counts sit in the chat store. Reserve spending outside the restorable chat data as specified in `launch.md`. The front program counts roughly on its own, so the form does not need the chat store. It keeps its counts in memory only. Its key lasts as long as the running copy, because a new key would start every hourly count again. Counts older than 24 hours go when the next form arrives, and everything goes when the copy ends.
There is no puzzle to solve and no third-party script. If these limits are not enough, Cloudflare Turnstile is the next step, and it needs a change to the privacy page.

## The AI agent

- After release checks: use plain TypeScript `fetch` from the Worker to that one site-only endpoint in `launch.md`. No SDK, key in the page, direct browser call, provider fallback, use of cash after Go runs out or automatic refill. The fixed greeting costs nothing. Send an opaque session tag for the chat. Provide the site text and this conversation only, without browser keys, sender tag, network address, phone identifiers or unrelated records.
- It has no tools. It sees the site's own words, its instructions and this one chat. It never sees another chat, a key, a phone or the spending.
- Its instructions hold nothing secret, because a visitor may get it to repeat them.
- A visitor's words go in as a visitor's turn, never into the instructions.
- The program, not the AI agent, decides what leaves. An answer is held back and one fixed line goes out instead when it holds a price, a link or an address that is not on the site, or more than 900 characters. A recap may repeat an email address or phone number the visitor gave in this chat, never a new link. The same line goes out for an unfinished sentence, for a number, month or length of time that nobody in the chat gave, and for a claim about clients, other visitors or an agreement. A number counts the same as a word and in digits, and a length of time needs its own count from the chat. A question may suggest a length of time or name another person.
- Show dots, then one validated answer. Never send partial text or a summary to the page.
- It asks one question at a time, without joining two. By answer 12, repeat what the agent understood and ask if it is right. Update a corrected recap, but never ask for confirmation again when the visitor has just confirmed it. In every recap without contact details, invite the visitor to leave them in a separate statement. Keep the reply markers private and send them back with the chat. If confirmation comes without a recorded recap, request a recap on the one allowed retry. After confirmation, thank them. Promise a reply only with an email or phone; otherwise ask again without a promise. The agent replies in the visitor’s language; the summary is in English.
- When a visitor asks for a person, the chat store marks it and sends that alert. If no email or phone was given, ask for one as the only question. Confirm only a delivered notification, without promising a join or time.
- When the model declines to answer, one fixed line goes out and the chat goes on.
- The page gives an answer 20 seconds total from Send, including network time. Allow up to 10 seconds for the first try and only the time left for one quiet retry after a transient failure. No extension for partial text. Discard incomplete output. No retry without a fresh reservation. Show only offline and the form; move unsent words, not messages already accepted.
- After three failed answers in a row the chat takes itself offline (cause: trouble). An unusable answer, including an unexplained HTTP 400, counts once per sender. A service that does not answer counts each time. It then checks every 5 minutes with synthetic text only, within all launch and spending limits. An unexplained HTTP 403 on an answer or summary takes the chat offline immediately for the same check. A successful check reopens it. A 403 on the check confirms an access failure and stops Go requests until the owner acts. Never auto-retry a billing or confirmed access failure as a transient error.

### The recap and the summary

The visitor confirms a recap. The recap is an ordinary message in the chat, in which the AI agent repeats what it understood.
The summary is a separate record, written afterwards by a second request. It never goes over a visitor's connection. So "Only you" is true.

| Field | Rule |
| --- | --- |
| name, kind, need | kind is owner, hiring, app-user or other; need is one sentence of up to 200 characters, or “Not stated yet.” when none was given |
| facts | up to 12: how they do it today, people, devices, timeline, budget, question, role, app, problem. Each names the visitor's message it came from |
| unknown | the questions still open |
| email, phone | kept only when the same characters stand in one of the visitor's messages |
| written, reply by, replied | reply by is the end of the second business day, Monday to Friday, Pacific time |

Report a request as a request, not an agreement. Split facts across their source messages. The program drops a fact whose message does not exist or was not written by the visitor. For a misplaced citation, use a unique matching visitor message. When the source check fails, leave the label open.
It is written when the visitor confirms the recap, closes the page or is quiet for 10 minutes. A later message leads to a new version.
If the AI agent cannot write it after at most three funded tries in an hour, or no safe call is possible, the notice says that a chat ended without a summary.

## Joining and leaving

Keep `answered_by` per conversation, not per device. Join cancels an unfinished AI answer before committing a single join event. Return this state and the unanswered-turn flag on reconnect, snapshots and deltas. A live wait replaces the existing alert title with Waiting for your reply on a new visitor turn, never a second alert. A joined owner answering clears the wait, not the join. Revoke a lost installation immediately without leaving; no answerer present is not permission for AI. A replacement paired through the command sees those joins. Even after end the join persists for a return, unless deleted. Restoring data must preserve latest explicit ownership for surviving chats, not roll an owner back to AI. Include only non-content ownership transitions outside rollback or pause uncertain conversations until reconciled. After a confirmed Leave, one available AI answer immediately for a pending live turn, otherwise await the next. Unavailable AI uses the site’s existing offline form.

If the site and chat service are working, the visitor keeps the ordinary chat, the existing join line and the ability to write. No dots suggesting an AI answer, countdown, presence, outage notice, automatic departure, delivery mark or promise. The visitor can wait without a reply. Loss of phone signal is not loss of the site. Only a genuine visitor-side outage or an applicable site rule uses the existing offline form. The service does not reveal phone loss or unpairing. After revocation, the owner can reply or press Leave on another paired phone or pair a replacement with the command.

For queued sends and Leave, see `message-format.md`. Send expires two minutes after the press, not after Join. A waiting alert replaces the existing one silently. Only the first notice sounds; no automatic departure alert.

At the monthly limit the phones, joining and writing go on working. A chat the owner has joined stays open.

## Closing admission

| Cause | New visitors | Running chats |
| --- | --- | --- |
| Owner turns the site chat off, `turned-off` | Form with the offline line. No new chat, including a first Send from an already open blank tab or reopening an ended chat | Chats with a first accepted message that are still live finish normally, including reconnect to the same live chat and the summary. End on recap confirmation, closure or 10 minutes quiet. All automatic limits, faults and deletion still apply |
| Daily/monthly or individual limit, `limit` | Form for those affected; reset at the applicable boundary if otherwise open | Only funded work can finish. No AI beyond a hard cap. Joined humans can keep writing; a chat needing unavailable AI sees offline and the form |
| Provider failure, `trouble` | Form while unavailable | Unanswered AI turns fall back to the form. A working human connection need not close. If the service itself fails, show the form for everyone |

Persist the owner’s requested state separately. `open-site-chat` sets it, never toggles it. Confirm or reread after 10 seconds without confirmation. `site-chat` reports effective admission to the phones, with a reset time only if known. An automatic stop outranks manual settings; neither a reset nor a good probe undoes a manual stop. Only the owner learns the cause. A prelaunch form makes no offline claim.

## Deleting

1. Serialize deletion with writes. Record the scope on the outside list before erasure and block further messages, AI work, summaries and history replay for that chat. Finish an interrupted erasure before confirming it or serving anyone. Never signal success on intent alone.
2. Remove the messages and their ids. Keep an already finished summary only on visitor deletion. Update the surviving inventory with the same decision. Discard late results.
3. Publish one phone event and replace the chat’s alert once: `messages-deleted` if a summary survives, otherwise `conversation-deleted`. A repeat, even from another tab or after a lost receipt, replays a retained outcome without another event or alert. A later owner deletion of that remaining summary is a new `conversation-deleted` transition. Reapplying an erasure during recovery never publishes another notice.
4. Only after commit, notify every attached visitor tab before closing it. Visitor deletion sends `done` with the delete call id; owner deletion sends `offline` with `forget: true`. Never send the latter for a visitor deletion. Distinguish the initiator from the deletion scope: either can delete the last record. Keep the confirmed outcome with the non-content deletion record for its original 60-day window; a replay does not renew it. See [receipt, retry and tab rules](message-format.md#a-visitors-deletion).

### When the receipt is gone

Resolve a retried `delete` before opening a replacement chat. Register the `hello.key` fingerprint in the outside inventory before accepting the first message. Index only chats with messages: remove this binding on erasure, even if a summary survives. Retain the lookup for replay only with the 60-day receipt. `hello` alone must neither create a record nor close the connection before the pending call can arrive.

- Replay a matching retained outcome first. Otherwise, finish interrupted deletions first. Under the same serialization as deletion, require an explicit, authenticated decision for the presented fingerprint from the complete outside inventory with continuous revision history. Check it against the reconciled live store at that revision.
- If both report messages, execute the pending visitor deletion normally. If both certify no messages for this fingerprint, including in a verified empty inventory, the erasure requirement is satisfied. Return `refused` with the original call and `why: deleted` (nothing left to delete), not `done` or an owner signal. Keep any surviving summary. Publish no event or alert and write no new receipt, id or date. The 60-day limit is unchanged.
- A missing browser key, a blank response, an unavailable store, an incomplete inventory or disagreement is not verification. Stay offline with the request pending, without old history or a new greeting, until a consistent result is available.

## Coming back after a crash, a new version or a restore

- At every start, before it answers anybody, the chat store reads the outside list and applies it. Nobody has to remember this step.
- Each restore gets a new history id. A phone with another history drops its copy and loads again.
- Cloudflare can bring the chat store back to any moment of the last 30 days. The command does it and says what is lost: everything after that moment.
- The outside list has its own storage, so that recovery does not reach it.
- Not tried: the local runtime cannot do such a recovery. The order rules were checked with a model of it, and `AC-app-104` tries it on Cloudflare before the chat opens.
- The store cannot go back to before its first start: that image has no history to compare, and the store would refuse to serve from then on. The outside list also keeps the outcome of the last restore, so that a run that lost the answer can read it.
- The owner's switch for new chats stays as it was just before the restore.
- An unpaired phone is on the outside list too, and so is a phone that a restore dropped. Otherwise a restore, or a second one to a moment the first discarded, would let it in again. The owner can also delete a chat that only the outside list still knows. Do not serve restored chats before reconciling ownership, revocations, deletion and spend.

## The copy on home storage

- Each night, and on the first successful connection after an outage, apply deletions **before** importing new words. Fetch changes in pages of 100. Commit files and their cursor together. Keep no older copies. After 20 days without a copy, mail the owner.
- Within the covered interval use the outside list’s explicit deletions. Remove messages and keep only a finished summary for visitor deletion; remove both for owner deletion. The deletion records still expire at 60 days.
- If the cursor predates the retained interval, is missing, lists different files or belongs to another history, reconcile every locally held conversation id, including summary-only files, against the outside list’s **current inventory**. It records surviving ids and whether messages or only a summary survive. Register a survivor before exporting it; change its entry only on an explicit deletion, never because the chat store was restored or returned nothing. Do not keep expired deletion ids or dates.
- For one consistent inventory revision, return an authenticated decision for each requested id: `keep`, `summary-only` or `remove-all`. Only the authoritative outside service, with a complete inventory and continuous revision history, can certify that a previously exported id no longer survives. A legitimately empty inventory still requires one explicit `remove-all` per local id. A blank, incomplete, failed, inconsistent or unverified response never permits pruning or cursor advancement. Retry and notify the owner if continuity cannot be established.
- Apply the complete decisions before a fresh download. Resume from the reconciled revision and catch intervening deletions before publishing the copy. Never reimport erased data from an older page. The copy key can read events and outside-list decisions only; it cannot delete, pair or write.

The [home job](../../chat/backup.md) uses the following calls on `/api/computer`. All use POST bodies over HTTPS, with no redirects, cookies, URL parameters or cached responses.

| Call | What it certifies |
| --- | --- |
| `challenge`, `copy-open` | Use the key approved with `copies allow`. Sign the compact JSON array `[challenge, site, "copy"]` in the same P-256 format as the Mac. A ten-minute copy pass is never an owner pass. Replacing the key ends existing copy access. |
| `copy-head`, `copy-check` | Identify the outside source, chat history, outside revision and upper event number separately. A restore changes history. Deleting a dropped chat can advance only the outside revision. Verify the same source and revision before applying deletions and again before publishing the download. |
| `copy-removals`, `copy-decisions` | Read explicit removals since an outside revision, or one decision per requested id when replay is not covered. A survivor absent from a restored image stays in the home copy. Reconcile summary-only files too. |
| `copy-events` | Page through the bounded event range. Import messages by id and the latest summary, not credentials, sender fingerprints, search terms or phone records. Retry on a changed revision. |
| `copy-finished` | Acknowledge the durable local commit. The service records its own time and the reported file count for `copies` and starts a new 20-day interval. Replacing the key preserves a pending warning or starts a new interval if the warning already went out. No change to chat data or permissions. |

## Size and cost

| What | Free plan | A day of 10 chats | The day's largest, 60 chats |
| --- | --- | --- | --- |
| Requests | 100,000 a day | about 200 | about 1,500 |
| Rows written | 100,000 a day | about 3,000 | about 34,000 |
| Stored | 1 GB in one store | 0.2 MB, so about 13 years | 1.2 MB |
| Processor time for one request | 10 ms for the front program. Cloudflare's pages differ on the store: 30 s on one, "as any Worker" on another | | |

Measured in the local trial, with the local tool's own work included: a message with its answer 1.1 ms, a page of 100 events 1.3 ms, a failed form of 3,900 characters 3.2 ms, one alert 4.1 ms. An empty request alone takes 3.9 ms in this tool. The code's own part of the form is 0.05 ms. Events go out in pages of 100, so each piece of work stays small.
If Cloudflare's machines need more, the paid Workers plan is $5 a month. Nobody switches to it without a yes.

## Alerts to Apple

Apple accepts only HTTP/2. In the trial, the normal web request failed. Cloudflare lists Node's `http2` module as a stub that does nothing. A connection the program opens itself worked: Apple's live and test addresses both answered, in 0.07 and 0.2 s. They asked for the key that this trial did not have.
The service speaks HTTP/2 with 112 lines of its own (`h2.ts` in the trial). They send small requests one after another and read only the status and the text. Tried against an independent HTTP/2 library: 60 answers with every status that Apple documents, whole and byte by byte, and 3,200 header blocks. None was read wrongly, and damaged ones never hung. That test goes into the build with the code.
Cloudflare's own machines were not tried, and someone reported on December 1, 2026 that the normal request fails there too. So the app's build starts with one test alert from a real Worker.
If that fails, Google's service carries the alerts for iPhones as well. It accepts normal web requests.
