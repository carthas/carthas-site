# Mails to the owner

They go only to the owner's own confirmed address, which Cloudflare sends to for free. Use the approved templates below.

| Mail | When | Holds |
| --- | --- | --- |
| A chat began | Until the app works: at a visitor's first message, once for each chat | The time. No words of the visitor |
| Chat answers | Until the app works: on confirmation, closing the last tab or ten minutes of silence | The visitor’s current answers by topic in their own words, optional name, reply details and due day if given, chat id and read command. No transcript, previous answers, guide or human replies. Never use visitor text in a subject |
| A message from the form | At each accepted form | Name, email, message. A reply goes to the visitor |
| The chat is offline | When the daily limit for new chats closes admission, and on reopening | Owner-only reason and next reset when known, otherwise no reopening promise. No visitor words, raw errors or keys |
| No copy for 20 days | When home storage has not fetched | The day of the last copy |

Once the app works, the first two stop. The operator turns them off with the app's first paired phone, on the owner's yes.

Use the `mail.*` subjects and bodies in `../copy/en.csv`. Insert only known values, no untrusted headers. A missing reset date is not a promise.
