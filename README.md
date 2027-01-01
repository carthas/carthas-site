# Carthas site

This is the [design hand-off](design/README.md), local scaffold, shared page components, page frame and shared chat format. Every page has its header, title, heading and footer. Home shows the still drawing and links to Services, Work and Contact. Work lists the published projects and opens a case study or a planning preview. Contact includes the form and both outcomes. Other pages get their content in their own build steps. The Worker answers the contact form and mails it to the owner. A separate local Worker implements the chat store. [Hosting and recovery](hosting/README.md) are gated separately. No mail leaves before the owner's address is set on the deployed Worker, and the package has no live domain binding.

## Build and preview

Use the Node version in `pyproject.toml` from the repository root. Install the locked packages once and again when `package-lock.json` changes. `.npmrc` keeps package install scripts off. Then build the static files:

```sh
npm ci
npx astro build
```

To edit with automatic reload, on this computer only:

```sh
npx astro dev
```

The server prints its local address, on port 4173. Stop it with Ctrl+C. [Edit a page](#edit-a-page) says what reloads by itself. When Astro detects a coding agent it leaves the server running in the background: add `--ignore-lock` and stop the server by its port. `npx astro preview` serves the last build instead. Neither server applies `_headers`, adds a missing trailing slash or runs the Worker. The gate checks all three on the local Workers runtime. The build replaces `dist/` each time. Keep local files elsewhere. Set `ASTRO_TELEMETRY_DISABLED=1` to keep Astro from sending usage data; the gate always does.

## Edit a page

Every change, a typo included, goes through a branch and a reviewed pull request.

1. **Start a branch** from the current main and run `npx astro dev`. Leave it running and keep the page open: it reloads after each edit below. Nothing outside this computer can open it.
2. **Edit the source**, never a generated file:

   | To change | Edit | Then run |
   | --- | --- | --- |
   | Fixed words | `text` in `design/copy/en.csv`, and `longest_example` when it repeats the words | the export |
   | A project | `design/content/work/<slug>/index.json` | nothing |
   | A page or a part of one | the template in `site/pages/`, `site/layouts/` or `site/components/` | nothing |
   | Colors, sizes and other styles | `design/tokens/*.tokens.json` or `design/components/components.css` | `uv run --locked python design/tools/generate.py`, then the export |

   The export is `uv run --locked python -m checks.inputs --write`. Restart the server after a change to the theme switch, the font or an icon: it reads those once, when it starts.
3. **Bring the design along.** The design prototype repeats the words, project records and styles, and the gate refuses an old one. Redraw it, naming the pages you changed from `design/screens.csv`, or leave out `--only` for all of them:

   ```sh
   export PATH="$PWD/node_modules/.bin:$PATH"
   uv run --locked python design/tools/render_screens.py --only work services
   ```

   A style can also change the component measurements. Follow the [design instructions](design/README.md#reproduce-from-the-repository-root) for those.
4. **Compare.** `git diff` shows the edit and every generated file it moved. To see both versions side by side, check out main in a second folder with `git worktree add ../carthas-main origin/main`, run `npm ci` there, and serve it with `npx astro dev --port 4174`.
5. **Open the pull request** after [the gate](#every-change) passes, with the source and generated files in one signed commit; main refuses unsigned ones. Read its **Files changed** tab. Once [hosting](hosting/README.md) is active, also open the preview it publishes for the pull request and compare that with the live site. Merge only after the review and the required checks.

**In the web editor.** GitHub's editor can make the same change: open the source file, edit it, and choose to create a branch and a pull request. It cannot run commands or show the page. Unless only a template changed, check the branch out on a computer and do steps 2 to 4 there before merging.

**Undo.** Before a commit, `git restore <file>` puts a file back. After a merge, press **Revert** on the merged pull request, or run `git revert` on a new branch. Either one opens a second pull request with the same review, checks and preview, and it takes the generated files back with the source. Never push to main or rewrite its history. To take a bad release down before the revert is ready, use [recovery](hosting/README.md#hosted-checks-only-after-explicit-authorization).

## Every change

Use the hand-off’s macOS arm64 image with uv, Git history, Python 3.14.3 and the pinned Node and Chrome versions. The format tests also need a JDK and `kotlinc` and `kotlin` on PATH (compiler pin in `pyproject.toml`, tested with Temurin 25.0.2+10). Run:

```sh
uv sync --locked
uv run --locked python -m playwright install firefox webkit
uv run --locked python -m checks.build
```

Install the Playwright browsers once and again when their pin changes. The check rejects stale inputs, installs the locked packages, runs the Astro build, verifies the output inventory independently against the navigation and project records, then runs pytest. Never rely on a successful process exit alone.

- `checks/` checks the templates, browser code and Worker as separate strict TypeScript projects, rejects direct presentation literals and checks the switch with and without scripts in Chrome, Firefox and WebKit. The empty light and dark backgrounds are a smoke test of the page ground.
- `design/tools/` runs with the same pytest invocation, including `design/tools/check`, the broken samples, browser probes and the separate TypeScript order check. After building, use `uv run --locked pytest` with a test path for a focused rerun.
- `package.json` and `package-lock.json` hold the exact versions of Astro, its checker, the TypeScript compiler, Rolldown and the Node declarations, with an integrity digest for each of the 362 locked packages. `[tool.carthas]` in `pyproject.toml` holds the Node version and the other tool pins. The gate also uses npm for an isolated locked Wrangler installation and tests the release tree with local Workers. The two locks stay separate so that the job holding the deployment key never installs Astro. Lighthouse belongs to the performance gate. `uv.lock` pins the Python tools.

## Shared page components

Use the Astro components in `site/components/`. The examples under `checks/` never enter `dist/`.

- **Frame.** `site/layouts/Page.astro` gives each page its head, Skip link, top bar, `main` and footer. Pass the `screen` id, and `names` where the deck's title has an open part, such as a project's title. Put the page's own `PageHeading` in the slot, because Skip leads to it, inside `<div class="page-top">` on every page except Home and Contact. The frame's styles are in the site part of `design/components/components.css`, which the prototype shares. It has no script beyond the theme switch: links, Back and Forward are the browser's own.

- **Navigation.** `SkipLink`, `BrandLink`, `MenuLink`, `TopBar`, `EmailLink` and `PageFooter`. Put Skip first and use the same screen id for `PageHeading` so its fragment targets the heading. The bar marks Work on project pages and Contact on form outcomes as the current section (`aria-current="true"`). Only an exact page match gets `aria-current="page"`. Pass the app records to `PageFooter`; the default empty list leaves Apps out.
- **Text and links.** `PageHeading`, `SectionHeading`, `TextBlock`, `TextLink`, `ProjectLink` and `StatementLink`. Give each its `elements.csv` id and put its content in the slot. Wrap large links in their level-two headings where the screen calls for them. Keep paragraph widths and bar gutters in the page layout. Use `StatementLink`’s muted state only for the less prominent line during motion, not the still.
- **Buttons.** `ThemeSwitch`, `PauseButton`, `PrimaryLink`, `SendButton` and `QuietButton`. The generated Home sheet styles the Pause control inside the picture. The Contact sheet styles hints and chat and form controls. Keep `contact.clear-chat.stays` on the description beside Delete this chat. Pending actions keep focus with `aria-disabled`; event handlers must also ignore them. The chat Send button has no loading state.
- **Contact.** `ContactPanel` holds the chat and the form in one place of one height. Pass the `look` that shows; the other one is `inert`. `SpokenLine` stands once after it, outside both looks. The parts inside are `MessageList`, `Message`, `WritingDots`, `DeleteQuestion`, `TextField`, `FieldProblem`, `ChatLength`, `NoticeLine` and `UnseenField`. The refused page builds its form from the last few with the `contact-failed` ids: the field to fix, or the line when sending is offline, takes the focus as the page opens. `site/contact.ts` holds the message limit and counts as the chat format does. A line or message keeps every character, a first line break included, so draw typed words only through `TextField` and `Message`. Contact shows the form only, until the chat arrives. `Page.astro` adds `site/assets/generated/contact.css` to Contact and the refused page, and the form's script to Contact.
- **The form's script.** `site/assets/scripts/contact.ts` sends the form, adds the lines and moves the focus. Without it the browser posts the same form. `site/form-script.ts` bundles it into the page's head, and `node site/form-script.ts` writes its exact bytes for hashing. `FormLines` keeps each line that it may add in a `<template>`, so the words come from the deck. It trusts only an answer with status 204 that repeats the id of its message in `Carthas-Message`.
- **Project and service parts.** `ProjectRow`, `Numbers`, `StatusLabel`, `PlainList`, `PairList`, `Steps`, `Diagram` and `PictureBox`. `Work.astro` and `Project.astro` draw the same records that `site/projects.ts` selects and orders for the routes. A study without numbers omits the entire measurement section. Incomplete measurements stop the build. `PairList` holds decisions and questions; `site/dates.ts` writes a record's day out in words. Only working projects can link to a next case study. The opening build has one, no public source links and no gallery. The later gallery uses neutral examples only in the staged checks.
- **Page styles.** `Page.astro` inlines the common sheet, then the additional sheet registered for that screen in `site/trusted.ts`. Home uses `home.css`. Work, case studies and previews use `work.css`. Contact and the refused page use `contact.css`. Edit the corresponding part of `design/components/components.css`, regenerate and export. `checks/policy.py` checks the expected sheets independently. In `checks/test_frame.py`, list the element suffixes between the page heading and footer in `CONTENT`, in order, including repeated instances. The keyboard check takes its stops from the element kinds.
- **Diagrams and pictures.** `Diagram` holds a wide and a tall drawing and the sheet shows the one that fits. Its words are the project's `diagram_text`. `PictureBox` keeps its place while a picture is late or missing and shows the picture's words after a short wait, without a script. Give it a day and a night file to follow the theme; the hidden one is not requested. The frame is the image a screen reader meets, so the pictures inside it are hidden from it.

Run `uv run --locked pytest -q checks/test_shared.py checks/test_frame.py checks/test_contact_parts.py checks/test_work_parts.py checks/test_projects.py checks/test_home.py checks/test_layout.py` after the build. The Home tests follow all five body links without scripts and check the still drawing and its focus target. The contact test opens every state of the panel and each reason of the refused page in the three browsers. The work parts test opens the project layouts with the longest text and late, missing and wrongly shaped pictures. The project tests check record order, destinations without scripts and a delayed font on Work at 320 pixels with doubled text. The frame test opens all 14 layouts in the three browsers: order, names, keyboard, history, contrast themes and fit. All three walk their pages with `checks/layout.py`: each width, both themes, 140% and 200% text and wide spacing, for overlap, sideways scroll, reading order, cut-off words, press size, color pairs and, in Chrome, the font. Give a new page state to that walk instead of writing another one. `checks/test_layout.py` puts one fault of each kind on a built page and expects the walk to refuse it. Each run first prints its system, browser versions, font and input digests. `checks/staged/` is a second Astro configuration that draws the real components with the approved cell examples into `.tools/staged/`. `checks/components.py` measures them with the generated styles and font, in both themes and at both text sizes: no word is cut off, each control is at least 44 by 44, and each color pair is one that `design/tokens/contrast.csv` lists. The look is compared [by eye with the guide drawings](design/acceptance.md#visual-comparisons), once for each build; no test compares pictures.

## Shared chat format

The [wire contract](design/contact/message-format.md) belongs to this repository. Edit only its two tables and shared samples, then regenerate and check from the root:

```sh
uv run --locked python design/tools/make_message_code.py design/contact chat/generated
uv run --locked pytest -q checks/test_messages.py
```

Commit the source change and the generated files together. The tests fetch the two Kotlin serialization jars from Maven Central into `.tools/` on first use and verify the pinned SHA-256 values on every run. No phone build or running service is required.

- The browser imports `chat/generated/visitor_format.ts` only. The service imports `chat/generated/message_format.ts`, which reuses the visitor types, rules and decoder. Neither module is included in the static pages.
- Use `decode(text, direction)` with the connection’s actual direction, never one supplied by a message. Dispatch only an `ok` result’s `frame`, not the original JSON. A nonempty events page also returns its last `cursor`, including skipped events. Apply it after accepting the page. The verdict-only `read(text)` is for structural checks, not dispatch. `supportsExactNumbers` must be true before starting browser chat.
- For the app, take `message-format.csv`, `message-parts.csv` and `message-samples.json` from `design/contact/` and `MessageFormat.kt` and `manifest.json` from `chat/generated/` at one reviewed commit. Record that commit in the receiving repository, verify the four SHA-256 entries and version, and keep these files read-only there. The manifest is independent of Git history.
- `chat/v1.lock` freezes the original field and event fingerprints, not a second schema. The check pins the lock itself and compares the current tables without an older checkout. Do not refresh the lock to make a breaking change pass. When publishing an extended contract, review `uv run --locked python -m checks.messages` against the lock before advancing its baseline and pin. A major change needs a separate version and the transition in the wire contract.

## Local chat store

Run `uv run --locked pytest -s checks/test_store.py` from the root. The gate and standalone checks use the same isolated `npm ci` from `hosting/wrangler.lock`, including Miniflare, esbuild and ws. It checks SHA-512 on download and cache hits without running package install scripts. It generates the Worker declarations from `worker/chat.jsonc`, checks the separate Node client, explores the real store through six actions, and exercises the service with local workerd, two SQLite-backed Durable Objects and disposable signing keys. The full gate additionally compiles the Worker and runs the original design checker. No SQL, credentials, phone app, network service or model access is needed to run the built checks. `checks/worker/service.ts` is a test-only entrypoint: its funding, pairing-link and recovery controls must never be deployed. The static preview does not run the Worker.

- `chat` owns the live connections and the content. `outside` must be a separate object, outside the chat restore target. The private binding is the trust boundary, not a public inventory endpoint. Use KV operations only. Under the chat object's serialization barrier, local transitions journal their outside change, apply it once at the checked outside revision, then finish locally. Erasure waits for the outside decision before wiping. Only committed changes reach attached tabs and phones. A pending journal is resolved before serving after restart. Never replace a failed outside read with an empty inventory.
- A restore changes the outside history first, then schedules a chat-only restore and restarts that object. Reconcile ownership, deletion scopes and revocations before reuse. A survivor missing from the restored chat image cannot authorize a replacement conversation under its old key. After a deletion notice expires, an older phone cursor gets a changed `ready.history` and must discard its copy before loading the current snapshot. The local gate runs the service's own restore and restart with an earlier image it kept itself; actual point-in-time restoration and CPU measurements require a later Cloudflare preview. Fetch explicit removals while the cursor is covered, otherwise reconcile every held id in pages of 100 against one revision.
- The service accepts only the site origin on `/api/chat`. `SENDER_SECRET` is a protected Worker binding for daily sender fingerprints. Each connection keeps a sealed, address-free ticket for at most 24 hours. A new day changes its billing tags without resetting the rolling traffic windows. On a 25-hour Pacific day the last hour gets a new tag for the same amount. With no binding or verified credit, new chat is closed. There is no mail sender, push or nightly job in this build. The outside ledger reserves in integer billionths of a dollar; after five minutes without a receipt its alarm counts the full hold as spent, without reducing the next day’s allowance for other senders. Without the `AGENT_KEY` binding and approved credit no request leaves for the AI provider. Read the [launch gates](design/contact/launch.md) before enabling any work.
- The [phone contract](design/contact/message-format.md) is staged. Link issuance, revocation and restore are open only to the [owner command](#owner-command); committing checked results is a private object operation. For interoperability, a pairing POST with `challenge: true` requests a nonce. The proof POST sends `challenge`, `code`, `signature`, `installation`, `signing`, `alert`, `service`, `address`, `name`, `app`. Use unpadded base64url for random bytes, raw uncompressed P-256 public keys, SHA-256 fingerprints and 64-byte ECDSA signatures. Sign UTF-8 compact JSON arrays with ECDSA P-256/SHA-256: `[challenge, site, fingerprint(code), installation, signing, alert, service, address, name, app]` for pairing and `[random, site, phone]` for a live phone. `site` is the canonical HTTPS origin without a trailing slash. A receipt is not a login. Neither proof nor query goes in a URL. The last alert after revocation can convey the one-use emptying receipt; receiving that alert is not part of these local checks.

## Owner command

`carthas-chat` runs on the owner's Mac: `chat/command/carthas_chat.py` with the Python standard library, and `authorize.swift` for the security chip and the drawn pairing code. [Its page](design/contact/owner-command.md) lists every call. It needs macOS with a Secure Enclave and the Swift compiler of the command line tools.

```sh
uv run --locked python -m chat.command.setup
```

Setup builds the helper, installs a copy of the command at `~/.local/bin/carthas-chat` and prints the public half of a new key. Give that value to the Worker as its `OWNER_KEY` setting; it is not secret, but keep it out of the repository. Until then `/api/computer` answers 503. The key file in `~/Library/Application Support/carthas-chat/` is sealed by that Mac's chip, and nothing goes into the Keychain. Run setup again after a change here: it keeps the key. To replace a lost Mac, set the new Mac's public half; that ends every pass of the old key.

- Each run signs the compact JSON array `[challenge, site, "computer"]` after Touch ID or the login password, gets a pass for 10 minutes and keeps it in memory. Challenges and passes live in the `outside` object, so a restore cannot bring one back. A 403 means no pass; nothing was done.
- Run `uv run --locked pytest -s checks/test_command.py` after the build. It runs the real command against the local Worker with a software key in place of the chip, drops answers after the service has acted, and reads the drawn code back. It makes no key on the Mac. `checks/owner.ts` tries every order of five sign-in actions, and of six store actions with restores to two moments, each stopped at every step.
- What the checks cannot show is the chip and its prompt. Before an opening, run setup on the owner's Mac and then `uv run --locked python -m checks.on_this_mac`. It runs the installed command twice against the real service on the local Worker, with one test phone, and ends with every call the service answered. Approve the first prompt and cancel the second: only one `open` may appear. The installed command itself knows only the site's address.

## Contact form and mail

Run `uv run --locked pytest -q checks/test_form.py` after the build. It starts the shipped Worker on this computer and sends the form in the three browsers, with and without scripts. The mail service accepts, refuses, stalls or breaks as each test asks, and the inbox exists only in memory. No account is needed, and no mail can leave. `checks/worker/form.ts` holds these controls and must never be deployed. `checks/form.test.ts` runs the same handler with a stepped clock: every order of up to four sends and waits for one message, both limits, and both sides' verdict on a field.

## Home copy

The [nightly job](chat/backup.md) runs separately on home storage. The Worker exposes only event and inventory reads to this key, never the owner commands. The outside object tracks completed copies and the 20-day warning independently of restores. No production route, timer or pairing is enabled by the build. Run `uv run --locked pytest -s checks/test_backup.py` after the build to check pages, recovery, both deletion scopes and warning mail against the local Worker with disposable keys and an isolated inbox.

## AI agent

`worker/agent/` holds the whole agent. It calls one provider address with one model, asks for whole answers, and never sends a part of one.

- `prompt.ts` holds the instructions. Nothing in them is secret. `provider.ts` stores their token count beside their fingerprint: after a change, count them again with the tokenizer that the model's maker publishes. A test fails until both agree.
- `provider.ts` bounds the input, sends the request and accepts a receipt only for the approved model, price, billing source and limits. Anything else stops all paid work until the owner approves fresh evidence. A refused text, a slow reply and a failed server are not stops. It reads the provider's public list once a day.
- `gate.ts` decides what leaves. One fixed line goes out in place of an answer with a price, a promise, an unknown link or address, more than 900 characters, an unfinished sentence, a number, month or length of time that nobody in the chat gave, or a claim about clients, other visitors or an agreement. A recap may repeat the visitor’s own email address or phone number. A question may suggest a length of time or name another person. These are rules over words, mostly English: they can hold back a harmless answer or miss a rare wording, and they cannot tell whether a question is a good one. The paid checks judge that. The summary check can repair a misplaced quotation and mark an unsupported fact as open. It cannot verify the meaning of a paraphrase or translation.
- `intake.ts` sends the agent its earlier reply labels without showing them to either client. A confirmation without a recorded recap uses the single retry to ask for a recap. There is one reservation for each request, at most one settlement, at most two requests for an answer and three for a summary. `store.ts` runs it outside the chat object's barrier, so Join and Delete never wait for it, and a late answer is stored nowhere.
- At 200 visitor-visible events the chat refuses new messages from the visitor unless a person has joined. After three failed answers in a row the chat closes and asks a made-up question every five minutes. A service that does not answer counts each time. An unusable answer or unexplained HTTP 400 counts once for each sender, under a salted fingerprint that is deleted within 24 hours, so one visitor cannot close the chat for everyone. People behind one address count as one. An unexplained 403 pauses chat for the same five-minute check. Success reopens it; a 403 on the check requires the owner to restore access. Each UTC day has five cents for these questions. When a long outage uses them up, the next try is on the next day.
- `mail.ts` writes the owner's notices. They leave only when a later part binds a sender as `OWNER_MAIL`.

`checks/test_store.py` runs the agent's checks with a stand-in for the provider. `checks/agent-live.ts` uses the local Worker and its sockets. `checks/agent-order.ts` runs every order of events through six steps on the real agent, rules and ledger; give it the name of a planted fault to see it fail. None of them costs money.

Use the existing OpenCode Go subscription with a site-only service account key kept in Secrets. Verify Global processing is allowed, training is disabled, **Use balance** is off and all three shared Go limits have room. Go controls fallback before dispatch. A receipt can detect a wrong setting only after a request. Never enable cash fallback or automatic recharge. See [launch controls](design/contact/launch.md) for privacy evidence, the approved site share and its last tenth reserved for finishes. Site limits count usage at list price, not cash. The site shares the plan with other tools, so any of them can exhaust it. A 402 or 429 stops work until fresh evidence. A higher allowance never increases test limits.

The chat may open only after the Go checks pass with a key of its own. They read it from the environment variable `AGENT_KEY`; let a secret manager set it, and never type it on a command line:

```sh
node checks/agent-paid.ts receipt <report.json>
node checks/agent-paid.ts references <report.json>
node checks/agent-paid.ts steering <report.json>
```

Obtain approval for Go usage before running. The runner checks the shared Go meters first. `receipt` makes at most two requests and may use one cent at list price. Confirm both receipts show Go and zero cash cost and compare them with the site key’s own usage before going on. `references` runs the ten chats of `worker/agent/references.json`, 12 turns each. An AI wrote these chats. The scripted visitors state details instead of confirming an unseen question. No person corrected the example answers, so a difference from one is something to read, not proof of a fault. `steering` makes the 60 attempts of `steering.json`. Each may use 25 cents of Go allowance at list price and stops at the first refusal or strange receipt. The report holds every answer, time, cost and difference. A person still reads the answers: the program checks for joined questions, the recap label, topic, details and confirmation question, and compares citations. It cannot judge whether a question was the right one or whether every claim is true. For steering it fails what its own rules forbid and lists every other text that the model wrote under `readings`. Read each nonfixed reply and each private summary in context, including refusals and requests the model describes rather than carries out.

## Inputs and boundaries

Change the sources in `design/`. Use `copy/en.csv` for fixed words and `content/work/<slug>/index.json` for project records. No page needs Markdown. Follow the design regeneration instructions for changed inputs and export the application subset with:

```sh
uv run --locked python -m checks.inputs --write
```

Review and commit both sides. Remove obsolete outputs explicitly. The design export copies declared artwork, font and tokens, writes the public address and profile links of `design/copy/profile.toml` to `site/data/generated/profile.json`, and writes `site/data/generated/en.json` with plural forms intact. Its `en-rules.json` maps shared element names to their owning keys and gives the character limits for substituted text. Browser code in `site/assets/scripts/` imports `./generated/tokens.ts`. Do not edit generated files by hand.

- Use `words(key, values)` from `site/words.ts` for plain English, including mail. Pass exactly the named fields as strings, except `count`, a nonnegative safe integer. Only 1 takes the singular. Templates call it directly, including for spoken labels: `<a href={link("/work/")}>{words("home.menu-work")}</a>` uses the shared Work label. Leave fixed words out of templates.
- `checks/test_words.py` exercises the English examples, aliases and boundaries against the TypeScript reader. The gate also checks the voice rules and scans the deck, project records, templates, text assets and built pages for the retired wording in `design/acceptance.md`. A human still needs to read for paraphrases and inspect pictures before release.
- `design/tools/theme.ts` is the switch source. The export copies it into `site/assets/scripts/generated/` for strict browser checking. The pinned Node runtime compiles it into every head, before the stylesheet. `node site/theme.ts` writes just the executable bytes to standard output, including the final newline, for hashing. No external script is served.
- The generated site sheet already contains both palettes, Space Grotesk and its two metric-adjusted fallback ranges. The switch follows the device until a choice is saved. With storage blocked a choice lasts on that page only. With scripts disabled the switch is hidden.
- Write pages in `site/pages/`, the shared frame in `site/layouts/` and parts in `site/components/`. Keep logic in TypeScript modules. Astro escapes text and attributes but accepts any address, so pass every `href` and `src` through `link(destination)`. `site/trusted.ts` alone supplies unescaped content: the generated CSS, the named decorative SVGs, the compiled switch and the search logo record. Only `Page.astro` and `Drawing.astro` may use it. `checks/templates.ts` reads each template with Astro’s own parser and refuses literal words, unchecked addresses, event handlers, spread attributes, client directives and unescaped markup elsewhere. The gate reads every address again in the built pages. Astro drops line breaks between inline elements: write `{" "}` where a space must stay.
- `site/pages/` is the opening route list. `site/projects.ts` reads the project records and `site/pages/sitemap.xml.ts` lists the pages that may be indexed. `site/files.ts` fingerprints the font and five generated images. `Page.astro` declares the transparent SVG tab mark and ICO fallback, the separate phone tile and one shared link picture with its English description. Keep all three frames in the ICO but advertise only its 48-pixel size so Chrome prefers the adaptive SVG in tabs. Home alone declares the 512-pixel search logo in Organization JSON-LD. Extend that record when adding search metadata. After the build, `astro.config.ts` writes `_headers` from `site/headers.ts`. Static pages share the site, Home and Work style hashes. Contact has its own policy for the site and form styles, the theme switch and the form script.
- Message not sent has no address, because only a refused POST shows it. Astro builds `site/refused/[reason].astro` like any page. Then `astro.config.ts` takes the pages out of `dist/` and writes them to `.tools/refused.ts`, which the Worker imports, so build the site before you check or bundle the Worker. Each page has a mark for each part that the Worker fills in.
- `checks/staged/` never builds into `dist/`. Its root stands for a refused POST body. Neither it nor the sample store pages are published.
- `worker/index.ts` answers `/api/contact` and refuses every other API path. [The form](design/contact/form.md) lists its steps. `worker/form.ts` reads and checks the form, `worker/post.ts` keeps its limits, and `worker/refused.ts` fills in the refused page. Every mail of the site leaves through `ownerMail` in `worker/owner.ts`, to one address. The separate Preview-only probe sends no mail. `worker/store.ts` exports the local chat routes and both Durable Object classes. The front program can delegate just these routes to `route` after the opening gates.

Code is MIT licensed. Site copy and artwork are not. See [LICENSE](LICENSE) and the [font notices](design/assets/LICENSE.md).
