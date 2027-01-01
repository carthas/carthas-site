# The command on the owner's Mac

Its name is `carthas-chat`. It is Python, with one small Swift part that uses the Mac's security chip. It lives in the site's repository, under `chat/command/`.

| Command | Does | Says |
| --- | --- | --- |
| `carthas-chat phones` | Lists paired phones | Name, paired on, last connected. For an unpaired one: empty since, or not empty yet. For one that a restore dropped: when |
| `carthas-chat phones pair` | Makes one link for 10 minutes; an older link stops working | The link as text, a code for the camera, and when it ends. With five phones: unpair one first |
| `carthas-chat phones unpair <name>` | Asks once, then shuts the phone out and sends the last alert. When two phones share a name it lists their ids, and an id works in place of the name | Shut out. Empty, or: not empty yet, run `carthas-chat phones` later. It says so when this stopped a pairing link that was still unused |
| `carthas-chat chats [words]` | Lists conversations, newest first, or those with a name, address or word of the summary | Id, day, name, live or ended |
| `carthas-chat chats show <id>` | Shows one conversation with its summary | The messages |
| `carthas-chat chats delete <id>` | Shows who it was and asks once, then deletes the chat and summary from managed stores; remove any mailed summary separately. It also deletes a chat that a restore dropped, so that no later restore brings it back | Deleted. For a live chat: the visitor sees offline |
| `carthas-chat site off`, `site on` | Closes or reopens admission for new chats | Effective state, reason and reset day only when known |
| `carthas-chat restore <time>` | Says what will be lost, asks once, then brings the chat store back. The earliest moment is 30 days ago or one minute after the store first started. Run again for the same time, it first says when the store went back, and asks only if something came in since | The moment it went back to, and how many deleted chats stayed deleted. A phone it drops counts as unpaired |
| `carthas-chat copies` | Says when home storage last fetched | The time and the count, and since when its key is let in |
| `carthas-chat copies allow <key>` | Asks once, then lets the key of home storage in. A new key replaces the old one | Before replacing a key: the old copy stops receiving deletions. For a move, copy the stopped job’s entire folder first, verify the new copy, then erase the old folder with approval. On success: Let in |

`chats [words]` picks the matches on the Mac. The words never go to the service.
After 10 seconds without an answer it says: not confirmed. Run it again; that does no harm. A value the service does not accept is named as that, and nothing was done.
A refusal or cancellation grants nothing. A run never reuses another run’s pass. `site on` cannot override a limit, fault or launch condition. For running chats at `site off`, see the admission table in `chat-service.md`. No internal error code is shown.
A visitor's words are wrapped to the width of the terminal and indented, so that no message can pass for the next one.
Its answers go to the screen only. It writes no log and no file with a visitor's words.

## How it proves itself

1. At setup the Mac's security chip makes a key. The private half never leaves the chip. A copy of its file is useless on another Mac.
2. The public half is a setting of the Worker. It is no secret, and it is not in the repository.
3. At each run the service sends fresh random characters. The Mac requires Touch ID or the owner’s password every time, even on consecutive runs, and the chip signs them together with the service's address.
4. The service then gives that one run a pass for 10 minutes. The pass stays in memory and is never written or shown.

No secret stands in the repository, on a command line or in a file.
If the Mac is lost, a new Mac makes a new key, and the next deployment replaces the public half.
`chat/command/setup.py` makes the key, installs the command and shows the public half. A second run keeps the key.

Before revoking the last phone, warn that visitors in joined conversations can wait until a replacement answers or explicitly leaves. A restore does not return control to the guide. Show a reset day only if known.
