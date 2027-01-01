# Nightly home copy

This is a **current mirror**, not a dated archive or a way to write back to the service. A visitor's deletion leaves only a finished summary; the owner's deletion removes the entire file. On a withdrawal or change of reply details, the next successful copy replaces the active destination and deadline. If only the mirror still has the summary, a withdrawal revision from the outside list clears those fields without deleting the rest. Earlier messages and data already mailed are not rewritten. Removing a chat from a restored image is not a deletion. A chat missing there may still be at home, and the owner can still delete it by id.

## Before installing

- Obtain separate permission for the nightly job and its initial pairing. No website build, test, or deployment installs it. Use the regular unprivileged account on the Linux home server, Python 3.11 or newer, OpenSSL 3 and systemd with the user manager running after logout and restart. Check `loginctl show-user "$USER" -p Linger` for `Linger=yes`, and check the clock is synchronized.
- Use only the **production `carthas-site` Worker at `https://carthas.com/api/computer`**, after its service checks. It must route the POST to `worker/store.ts`, with `OWNER_KEY` from the installed Mac command, `SENDER_SECRET`, the persistent `CHAT` and separate `OUTSIDE` bindings, and the `MAIL` binding and confirmed `OWNER_ADDRESS` available to `Outside` through the shared `ownerMail` adapter. The static preview, local test Worker, inactive API and any earlier deployment without the copy calls are not pairing targets. Verify the warning path to the account's confirmed inbox in the authorized service checks. Never install the test controls.
- On the owner's Mac, check `carthas-chat copies` first. Each invocation asks for fresh approval. Stop on a missing command, an unavailable service or an unexpected existing pairing. Do not replace another job's key as part of a first pairing.
- Confirm the selected location is a private local filesystem, **not** covered by a share, container mount, sync, snapshot, administrator job or off-machine backup. Check those exclusions explicitly before storing any real data. The parent must already exist. Use the same location for setup and the service's `--folder` argument. Use an absolute path if changing it. Keep room for the current files and one batch of changes. Never place the folder in a working copy.

## Install and pair

Use these commands on the home server from a clean copy of the approved release. Install the small program and user units only. Do not enable the timer yet.

```sh
install -d -m 700 "$HOME/.local/lib/carthas-copy" "$HOME/.config/systemd/user"
install -m 600 chat/backup.py "$HOME/.local/lib/carthas-copy/backup.py"
install -m 600 chat/carthas-copy.service chat/carthas-copy.timer "$HOME/.config/systemd/user/"
systemctl --user daemon-reload
systemd-analyze --user verify carthas-copy.service carthas-copy.timer
python3 -I "$HOME/.local/lib/carthas-copy/backup.py" setup --folder "$HOME/.local/share/site-chats"
```

Setup prints **only the public point**. Repeating it uses the same key. Transfer only that public value through a trusted channel, not a visitor message or a repository. On the owner's Mac, use `carthas-chat copies allow <public-point>` with that value. Approve the Mac prompt and confirm only this pairing. A different point replaces the previous key and invalidates its passes. If the answer is lost, run the same command with the same point; it identifies an already accepted key. No Mac key or pass goes to the home server.

## Check and operate

Start one fetch, then check it before enabling the timer:

```sh
systemctl --user start carthas-copy.service
systemctl --user show carthas-copy.service -p Result -p ExecMainStatus
stat -c '%a' "$HOME/.local/share/site-chats" "$HOME/.local/share/site-chats/key" "$HOME/.local/share/site-chats/cursor"
find "$HOME/.local/share/site-chats/chats" -type f -name '*.json' -printf . | wc -c
```

Require success, exit 0, modes 700/600/600 and the same count and fresh completion time from `carthas-chat copies` on the Mac. An authorized empty inventory can yield zero. Check only counts and permissions, not transcripts. Then:

```sh
systemctl --user enable --now carthas-copy.timer
systemctl --user list-timers carthas-copy.timer
```

The timer runs nightly at 3:30 AM Pacific, catches up on boot and retries failed jobs hourly. Check the next run, then the following completion on both machines. The outside object sends one warning after 20 days without a completion, including a missing first copy. A completed fetch starts a fresh interval. A replacement key keeps an earlier pending deadline; if the warning already went out, the new key starts another 20 days. An interrupted acknowledgement can leave the recorded time behind the files. Retry the job; never edit its cursor to mark success.

Read files only with the service idle after a successful run. `chats/` holds one JSON file per chat, with `id`, `messages` and/or `summary`. The job locks the root, finishes any sealed batch in `.ready`, discards unsealed `.draft` files, verifies inventory continuity using `source`, then processes the next batch. If the files no longer match the ids saved in the cursor, the job checks all known ids against the outside list and downloads from the beginning. Do not move individual files, keep a previous version or restore a deleted chat from a spare copy. Repeated refusal requires checking pairing, storage, and the outside inventory; **do not** clear the source or treat an unavailable service as an empty store.

### A missing file after a restore

If the service can no longer supply a surviving chat and its home file is lost, the job refuses to finish. **No new chats are saved until the loss is resolved.** Verified deletions still take effect.

1. Stop the job as below. Compare `ids` in `cursor` with the `<id>.json` filenames in `chats/`. Do not edit the cursor or clear `source`. If storage can recover the missing current file, recover it in place with its private permissions. Do not use an older copy.
2. If recovery is impossible and the owner accepts the permanent loss, use `carthas-chat chats delete <id>` on the Mac for that exact missing id. Confirm only if the command identifies a chat dropped by a restore and the owner approves deleting it and its summary. This also prevents a later restore from bringing it back.
3. Run and check one fetch as above before re-enabling the timer. The job now has either the file or an explicit deletion.

## Stop or remove

Stop the timer first. Wait for an active fetch to finish if possible. A stopped fetch needs a successful run before reading the mirror again.

```sh
systemctl --user disable --now carthas-copy.timer
systemctl --user stop carthas-copy.service
systemctl --user is-active carthas-copy.timer carthas-copy.service
```

Require both inactive. Stopping does **not** revoke the key or erase files.

**Every move** needs the old mirror. A fresh download can look complete but omit chats that a restore dropped. Their only remaining copy may be in the old folder.

1. With both jobs stopped, check the new location as above and run setup in an empty private folder there to make a new key. Copy the whole old mirror into that folder over a private channel, including `source`, `cursor`, `chats/` and any hidden staging directories. Leave only `key` behind: keep the new folder's own key. Verify the transfer, ownership and modes before continuing.
2. Authorize the replacement public point on the Mac. Check the first fetch and its receipt as above before enabling the new timer. If verification fails, keep the old folder private and stopped while resolving the problem.
3. The old folder no longer receives deletions. With the owner's separate approval, verify the exact old location and erase the entire old folder, including its key and staging directories. Confirm it is gone. Never retain an archive.

**For retirement**, the owner command replaces rather than unpairs a copy key. Approve a fresh unused point, destroy the corresponding private half and verify the old job is refused. Expect one warning at the pending deadline or in 20 days if the previous warning already went out, not repeated notices. With separate owner approval, verify and erase the old folder as in step 3.

On the retired system remove just the installed program and units, not the owner's Mac command:

```sh
rm "$HOME/.config/systemd/user/carthas-copy.service" "$HOME/.config/systemd/user/carthas-copy.timer"
rm "$HOME/.local/lib/carthas-copy/backup.py"
rmdir "$HOME/.local/lib/carthas-copy"
systemctl --user daemon-reload
```
