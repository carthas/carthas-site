# Contact launch checks

Keep chat closed until the checks pass and the owner explicitly enables it with `site on`. Before opening or without scripts, show the independent form without an outage claim. During a chat outage or at a limit, keep the form usable and show the offline line. A manual stop blocks new starts, not a live conversation. Do not open chat just because a limit expired.

## Fixed questions and mail

- Walk all four English paths, skips, `person`, corrections by displayed number, separate confirmation and `no reply`. Check confirmation both with and without a destination. Check Join, Leave and interrupted connections. Compare the messages and notices with `../copy/en.csv`.
- Use made-up visitor data and an isolated inbox. Check that the start notice has no visitor words. Compare each emailed answer by topic with its current visitor message. Include numbers, multiline text, long answers and a language other than English. Replaced answers, messages to a person and the transcript do not belong in the list. No outside requests from the guide.
- Check the protected sender binding and the single confirmed recipient. Test actual delivery and recovery only on an approved preview. No message bodies, contact details, search terms, credentials or exception text in diagnostics. Verify the notices about email, retention and deletion against what actually runs.

## Service and recovery

- Apply `chat-service.md` and `message-format.md`. Check sender, chat and site limits, idempotent retries, both deletion scopes and the nightly copy. Restore an earlier image and confirm that deleted content and withdrawn destinations stay gone. Check the missed-copy warning. Require evidence on the real service before opening.
- At first preview measure actual Cloudflare CPU for the form, fixed guide and answer list including interruption (AC-app-100, AC-app-121). Each invocation must fit 10 ms; network time is separate. Check Send to the whole visible answer: p95 below 10 seconds and every answer below 20 seconds. No silent deadline extension. Only the form can move to Lambda.
- Keep the approved Mac setup and per-command Touch ID or password, permission for the nightly home job, approval before switching off the two interim chat mails, and the app’s later Apple alert credential. The operator handles installation, settings, checks and monitoring. No owner web dashboard. No paid hosting change without a separate decision.
