# Mails to the owner

They go only to the owner's own confirmed address, which Cloudflare sends to for free. Use the approved templates below.

| Mail | When | Holds |
| --- | --- | --- |
| A chat began | Until the app works: at a visitor's first message, once for each chat | The time. No words of the visitor |
| Summary | Until the app works: when a summary is written, and again when a later message changed it | Only the validated summary fields, reply-by day if due, chat id and read command. Never attach, quote or include the transcript. If unavailable, send only the id and a missing-summary notice |
| A message from the form | At each accepted form | Name, email, message. A reply goes to the visitor |
| The chat is offline | When it takes itself offline, and when it opens again | Owner-only reason and next reset when known, otherwise no reopening promise. No visitor words, raw errors, keys or prompts |
| No copy for 20 days | When home storage has not fetched | The day of the last copy |

Once the app works, the first two stop. The operator turns them off with the app's first paired phone, on the owner's yes.

Use the `mail.*` subjects and bodies in `../copy/en.csv`. Insert only known values, no untrusted headers. A missing reset date is not a promise.
