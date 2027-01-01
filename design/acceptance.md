# Items 11 and 12: how to use the checks

`criteria.csv` is the authoritative table. A criterion is a delivery obligation, not a test result. No production screenshots, customer material, credentials or private reader examples go in this planning set. The 14 page layouts include one shared preview template, two outcomes for forms and three future store templates. This is not a count of live addresses.

## Join and ownership

Use the 17 flows in `flows/`. Read each input with its corresponding accessibility rule; join the interaction rows by `(element,event)`. The numbered steps lead into paths; `covers` names a complete path, a `screen.state` or `app`, never a step. The two approved service links have no line at rest. The approved About profile and silk placeholder are ready for opening; no portrait is required. The script order is the exact theme output in each head, plus either the two Home outputs or the Contact chat, never both. The edge counter is separate.

The host of a `screen.state` owns its state and spoken rows. The owner of the main use case owns its alternate paths, including ones ending elsewhere. `app` belongs to `release-check` for the cross-page verdict. The Owner column below names the producer of the evidence, not a second owner. The component builder looks at its guide sheet. Keep a single test per fact: parameterize with the relevant IDs and report all the rows proved by a run. Report results by id, variant, version and evidence. If different sections use the same trace, capture it once. Do not count a drawing as proof of speech, elapsed time, delivery, history or energy usage.

| Group | First and last IDs in file order | Rows | Owner |
| --- | --- | ---: | --- |
| Visitor paths | AC-UC-01-main-01 … AC-UC-17-e-01 | 129 | Flow owner |
| Screen states | AC-home-full-01 … AC-home-full-glint-01 | 57 | Page owner |
| Accessibility rows | AC-home-full-02 … AC-app-support-full-17 | 300 | Page owner |
| Copy and pages | AC-app-01 … AC-app-12 | 12 | Content |
| Work and publication | AC-app-13 … AC-app-25 | 13 | Project pages |
| Contact in three engines | AC-contact-loading-03 … AC-contact-full-31 | 30 | Contact page |
| Inputs and navigation | AC-app-26 … AC-app-31 | 6 | Shared navigation |
| Silk current | AC-home-full-23 … AC-home-full-44 | 22 | Home motion |
| Speed and script boundaries | AC-app-32 … AC-app-45 | 14 | Performance and deployment |
| Accessibility targets | AC-app-46 … AC-app-72 | 27 | Accessibility |
| Real readers | AC-app-73 … AC-app-77 | 5 | Accessibility |
| Packaging and search | AC-app-78 … AC-app-86 | 9 | Search and scaffold |
| Upkeep | AC-app-87 … AC-app-95 | 9 | Maintenance |
| Operating limits | AC-app-96 … AC-app-99 | 4 | Hosting |
| Contact service | AC-UC-05-b-02 … AC-app-130 | 41 | Contact service |
| Contact limits and release | AC-app-131 … AC-app-139 | 9 | Contact service |
| Cross-cutting checks | AC-app-140 … AC-app-143 | 4 | Check infrastructure |
| Pages beside their guides | AC-about-full-24 … AC-work-full-20 | 15 | Page owner |
| Components beside their guides | AC-app-144 … AC-app-174 | 31 | Component owner |

`fixture` points to one or more space-separated `mockups/fixtures/<screen>.<state>.json` files, a shared design data file, or a named build input. For paths, the fixture is the starting example and the branch in `given` and `when` supplies the variation. Use the shared site, app, conversation, message and no-address files. Separately test the longest permitted strings, 140% text stress, and native zoom. `content/work`, `components/samples.html`, `copy/en.csv`, `navigation.csv`, `accessibility.csv`, `states.csv`, `components.csv` and `criteria.csv` are relative to design. Resolve `message-samples.json` in `contact/`. The named build inputs are the clean output tree, deployment inventory, maintained workflows, page budget and the actual request and timing traces, not new product files.

For each accessibility row the first token of `given` is the exact element id. Compare in every applicable state, instance, theme and browser, not just the first fixture. Drive both sides of conditional visibility: listed/unlisted, published/unpublished, numbering missing, private or second project, launch/future reply and sample/cleared media. Also test absence in all nonapplicable states. Expand `full` and `offline` to their variants. Check label, role, current value, hint, heading level, reading order, grouping, state, announcements and actions, including empty cells (no extra semantics). Resolve label families for Pause/Play, counts, field problems and no-script failure reasons to the exact active keys and plural. The opening mark is not a portrait. Keep native links and buttons: the prototype's example navigation is not the implementation. The software-only test hooks must not ship.

### Contact crosswalk

Each left-hand alias names the same test as the right-hand ID, not another check. Use the right column in service documents. The two conditional streaming checks now protect whole replies and whole-reply CPU. Transport fragments are not a visible reply. Use only the selected model on OpenCode Go with global processing, no training and no balance fallback. Do not send a permission email, await a reply or substitute a different host. Check public privacy facts at opening, without asserting any unconfirmed operator, processing location or endorsement. The public disclosure may say a summary exists; the visitor never receives the private summary object. The phone switch is a later integration, not a launch control.

| Service draft | Joined criterion |
| --- | --- |
| AC-UC-05-contact-01 | AC-UC-05-b-02 |
| AC-UC-05-contact-02 | AC-UC-05-d-02 |
| AC-UC-05-contact-03 | AC-UC-05-f-02 |
| AC-UC-05-contact-04 | AC-UC-05-f-03 |
| AC-UC-05-contact-05 | AC-UC-05-g-02 |
| AC-app-contact-01 | AC-app-100 |
| AC-app-contact-02 | AC-app-101 |
| AC-app-contact-03 | AC-app-102 |
| AC-app-contact-04 | AC-app-103 |
| AC-app-contact-05 | AC-app-104 |
| AC-app-contact-06 | AC-app-105 |
| AC-app-contact-07 | AC-app-106 |
| AC-app-contact-08 | AC-app-107 |
| AC-app-contact-09 | AC-app-108 |
| AC-app-contact-10 | AC-app-109 |
| AC-app-contact-11 | AC-app-110 |
| AC-app-contact-12 | AC-app-111 |
| AC-UC-15-contact-01 | AC-UC-15-main-02 |
| AC-UC-15-contact-02 | AC-UC-15-m-02 |
| AC-UC-15-contact-03 | AC-UC-15-n-02 |
| AC-UC-15-contact-04 | AC-UC-15-m-03 |
| AC-UC-17-contact-01 | AC-UC-17-b-02 |
| AC-app-contact-13 | AC-app-112 |
| AC-app-contact-14 | AC-app-113 |
| AC-app-contact-15 | AC-app-114 |
| AC-app-contact-16 | AC-app-115 |
| AC-app-contact-17 | AC-app-116 |
| AC-app-contact-18 | AC-app-117 |
| AC-app-contact-19 | AC-app-118 |
| AC-app-contact-20 | AC-app-119 |
| AC-app-contact-21 | AC-app-120 |
| AC-app-contact-22 | AC-app-121 |
| AC-app-contact-23 | AC-app-122 |
| AC-app-contact-24 | AC-app-123 |
| AC-app-contact-25 | AC-app-124 |
| AC-app-contact-26 | AC-app-125 |
| AC-app-contact-27 | AC-app-126 |
| AC-app-contact-28 | AC-app-127 |
| AC-app-contact-29 | AC-app-128 |
| AC-app-contact-30 | AC-app-129 |
| AC-app-contact-31 | AC-app-130 |

## Gates and data

Use uv-locked Python with pytest and Playwright, and the existing protocol order checker as its own approved gate. Build from the repository root with `uv sync --locked`, `npm ci`, `npx astro build`, a nonempty inventory check, then `uv run pytest`. Keep design validation and broken samples in the scaffold check. Derive targets from the joined files, not from the program under test. Pin test dependencies and browser builds with checksums. No new visitor script, cloud credentials or Pillow dependency for the checks. Use the approved generated media directly. `uv run --locked python -m checks.build` runs the build, inventory guard and pytest together. Check the templates with `astro check`, and the browser code and Worker separately with the pinned strict compiler. Review each template with Astro’s own parser: refuse literal words, unchecked addresses, event handlers and unescaped markup outside the two named templates. Test that hostile text stays text in content and attributes, and that unsupported destinations are refused in templates and again in built pages. Serve on loopback only: `npx astro dev` while editing, `npx astro preview` for the last build. An axe-core distribution pinned as a test tool may run inside a disposable browser, not in published assets.

- `every-change`: run deterministic checks on each change and report each test key. Start each family with its owning implementation; until then show not implemented rather than a green result. Test later states with isolated sample data as soon as their template exists, never publish those samples. A stage condition is not a reason to omit a row. Re-run the full set and all affected journeys before release. No retries or real visitor data. Repeat timing-sensitive checks ten consecutive times or three on each device. Separate measured network runs use their specified sample sizes.
- `before-release`: run at the first preview or release stage named in the check, then whenever the behavior changes. A look at a guide drawing belongs to the change that builds the page or component. In particular, run the entire Contact event matrix on every related change; repeat NVDA and simulated iPhone on Contact changes and physical checks before opening. Re-run the live flash gate on any drawing, color, speed, thickness, flare or rendering change. Protect public, paid, credentialed and device checks with the applicable approval first. If a platform cannot run, report the gap and hold that stage. Never record inaccessible devices as passes.
- A post-cutover or scheduled criterion in this two-value schema means prove scheduling, stop conditions and the report on isolated data before release; actual results remain due at the stated live stage. Deployment checks stop on missing, unmeasured or over-budget evidence. A deployment that serves files only does not wait for the CPU measurement. Compare preview and production without removing preview noindex: use the same page bytes with production response headers on private loopback for indexability. Keep all three preview reports, check for no SEO loss other than the preview-only header, and require 100 on the indexable version. A signed-out form result or a 404 must not be made searchable to improve a score. Run the mobile profile with 150 ms round trips, 1.6 Mbps and 4× CPU slowdown. Tool-only updates use pinned wrangler locally, not a shared deploy token. Check the served counter-inclusive release. Field and maintenance reviews use their own schedules and are not evidence about pre-release speed.
- After actual Go allowance, receipt, privacy, delivery, recovery, CPU and service checks, use the agreed chat on opening. A failed or unfunded service check leaves the independent form available and the chat gate red; it never silently changes the planned opening to form-only. Check all four fixed English paths. Compare the ten private summaries and the 60 steering cases independently against current answers. Any paid rerun needs approval. Never spend, launch, raise a limit or silently substitute a provider. Later phone checks belong to their integration milestone. Test both foreground and background, reconnect, deduplication, form-only, and refusal paths. Compare speech separately from rendered state.

## Wording and publication

Validate both templates and built output, including metadata, assistive text, email variants, share images and public files not linked by a page. Compare decoded text nodes after joining adjacent inline spans and normalizing case, punctuation and spaces. Use the corrected key allowlist. The following forbidden fingerprints allow a check to find old text without putting the old lines back into the project. Compare SHA-256 of each indicated consecutive word window, joined by single ASCII spaces, UTF-8. Tokens are lowercase ASCII letters and digits after Unicode NFKC and case-folding. Include ASCII and typographic apostrophes as separators. A new wording still needs a human read for equivalent promises. Inject each retired line in a disposable check outside publication inputs to prove rejection.

| Retired meaning | Words | Digest |
| --- | ---: | --- |
| Old first service | 3 | `0e24d67f5cf7a6a14842454cb7766b381f12cc190ad12595ee185be255165825` |
| Fixed price per milestone | 10 | `7d9de2b83fac9b658ace28bb1dc82482f76972152fec41c44b47caf33dfbb322` |
| No overrun charge | 9 | `1fce501a24eb777997ff92a05dcb4c5171b61ab934a0382f6fff9230f80ece8d` |
| Ownership on payment | 11 | `0345b79f4a5a8fa884c538fc06bea71ac135d134b7dbc3fcd0637fbad785dffa` |

Read the four ordered heading/reason pairs in the corrected project record. Reject all other stories, including disguised additions outside the list. No source notes or measurement ledger in the repository. Before any public commit, review the complete history to be published, including unreachable-by-navigation files, rendered metadata and embedded media. Use only an approved generic check-up description; no identifying test blacklist or private evidence belongs there. Treat permission to mention a plan as narrower than permission for a case study. The reader’s gallery is a separate later stage: names and art are separate decisions. No art permission means opening with the diagram and no gallery. If permission for the name is refused, replace the name consistently first. Publish no sample portrait, gallery, proof, or private layout. Any cleared media requires a new review of the images, text, sizes, both themes and alt descriptions before use.

## Visual comparisons

A drawing is a guide, not a target for pixels. `design/tools/render` draws the guides from the sources in this folder, and Git ignores them. `mockups/pictures/` then holds one drawing for each of the 14 pages, a second one for the five whose columns stack on a phone, and one for Contact when the form replaces the chat. `components/sheets/` holds one sheet for each visible component, with every state by night and by day. `criteria.csv` names each drawing once, and `design/tools/check` refuses a page or visible component without one, and a name that cannot be drawn.

1. When a page or component is built, put it beside its guide and look at both once, at the width and theme of the drawing. Look again when a change means to alter the appearance. Accept small differences that do not hurt use, such as a line that wraps elsewhere or a few pixels of space. Fix a wrong word, sign or color, a lost part, or a different order or emphasis.
2. No test compares pixels, and no accepted screenshots or picture fingerprints are kept. States without a drawing follow `states.csv`, the prototype and the other rows of `criteria.csv`.
3. Programs check what an eye misses. Every page state of the prototype is measured in Chrome, Firefox and WebKit at the six widths of `mockups/devices.csv`, in both themes, and with doubled text at 320 CSS pixels: nothing overlaps, leaves the page, loses its reading order or is under 44 by 44 to press. Chrome also reports text that leaves the window and letters from a font other than Space Grotesk. Every built page and component passes the same checks, and also cut-off words, color pairs, and 140% text at 320, 768 and 1440. A new page or state joins `checks/layout.py` as it lands. The measurements are taken fresh and never saved.
4. Later gallery and portrait examples use neutral media only, never a private photo or painting. Substitute approved public assets solely in a later reviewed change. Delayed assets keep their frames and descriptions. The store and human-join examples use staged data only. Keep message timestamps and public examples fixed, not derived from system time.
5. Check the moving drawing by its numbers, with visible time frozen at zero, after the glide. Test real scrolling, sticky geometry, hit targets and both travel directions. Do not replace the live artwork with the drawing. Test 0%, 50%, 91%, 100%, paused at half while scrolled to the end, plus still, waiting, interrupted and failed. Read the positions again at +400 ms to separate drift from transformation. The approved motion specification places the lower tick **61 ms after** the upper tick. Do not add the offset to elapsed time: that starts the lower side early. Check the tick schedule, not just absolute offset: for tick 1, upper 110 ms and lower 171 ms, never 49 ms. The initial static pose uses strike zero. Before the first lower strike there is no lower pulse or lower contribution to flare. Reject reversed offsets even when the still looks right.

## Accessibility execution

Use [WCAG 2.2](https://www.w3.org/TR/WCAG22/), [ARIA 1.2](https://www.w3.org/TR/wai-aria-1.2/) and [ARIA23](https://www.w3.org/WAI/WCAG22/Techniques/aria/ARIA23) as cited in accessibility.md. Run every row of its sections 6–9, not just the happy path. For Chrome, Firefox and WebKit record event, elapsed visible time, active element, group and description, draft value, ordered polite additions, button availability and counts. Use a controlled clock and local fixtures to drive the actual page. Exercise the trial’s short, eight-tick and seventeen-tick responses, the four focus origins, delayed and refused connection, script failure, overlapping history, background, keys, repeated deletion, counts, empty/invalid form, rejected, silent and accepted sends. Check exact text from the deck after interpolation. Distinguish the browser’s output from what a reader actually speaks.

### Flash measurement

Run `design/tools/measure_flash.py` on isolated frames from the built page. Decode the browser's PNG frames in the pinned browser instead of with Pillow; pin numerical processing separately and batch in overlapping windows. Require a successful exit and check the reported peaks in pytest: incomplete windows or no changing animation in the active sample are failures. Keep the recorded peak and location. At 30 frames/s use 168 intervals’ worth plus guard frames (170 total) per sample. Scan **every** overlapping second and spatial window, not just every third frame; pad narrow strips with the actual page ground. Include flare, pulse, glint, reversals and both real window edges at all widths. Test measured line thickness and report raw and qualified results separately. The seven-pixel fine-pattern treatment cannot excuse wider or unrelated changes. Review general and red flash transitions against the [threshold definition](https://www.w3.org/WAI/WCAG22/Understanding/three-flashes-or-below-threshold.html); a count of saturated-red pixels alone is not proof. Stop above 10,912 square pixels flashing more than three times in a second in any 341 × 256 window, not at the looser 21,824 standard. Reject a stroke of 3.4 px or more. Verify the gate rejects 10,913 and the width boundary; confirm 10,912 passes. Recheck at display rate if stepped frames could miss a faster transient.

### Real readers

For each run, record OS, browser, assistive technology version, scenario, expected and actual utterance order, count, focus and retained text using test data only. Normalize reader-specific role words and punctuation, never omissions, duplicate or cut-off messages. Verify known speech first. Where output cannot be captured, use a crew-observed run on the same isolated system and document it; no DOM-only credit. Follow the same event and field matrix on each applicable platform.

- **NVDA, Windows, Chrome:** a disposable hosted interactive Windows desktop, not a service session. Pin the official [NVDA portable release and options](https://download.nvaccess.org/releases/2025.1.1/documentation/userGuide.html#CommandLineOptions) and browser, verify the downloaded release checksum, create a clean portable copy in an empty temporary directory and start with an isolated profile. Enable Tools → Speech Viewer in that profile. Run headed Chrome with the test page in the foreground. Use Python pytest with Windows native keyboard events, including browse and focus modes. Read only the new text from the [viewer’s text control](https://github.com/nvaccess/nvda/blob/master/source/speechViewer.py) through Windows UI Automation from Python, without focusing it or hovering over it, which can suspend updates. Check an opening heading and closing marker; missing markers, stale output or an empty trace fail. Compare speech requests and actual focus with the scripted sequence. Verify interruptions with the reader’s speech output, not just queued text. No Node project, JS test adapter, paid JAWS license or package manifest. Stop both processes and destroy the test profile and desktop.
- **Mac and iPhone simulator:** isolated hosted Mac, Safari and real VoiceOver. Capture the Mac’s speech panel or listen on the test desktop. Use Swift and [XCUIVoiceOverService](https://developer.apple.com/documentation/xcuiautomation/xcuivoiceoverservice) on a supported Xcode/iOS 27+ simulator for names, rotor order and activation. Never count simulated focus transfers or spontaneous spoken updates as iPhone evidence.
- **TalkBack:** clean Android emulator with TalkBack enabled and headed Chrome. Use native accessibility gestures and keyboard entry. Capture spoken output or the reader’s speech display, not just Chrome’s tree. Check re-entry at the composer, announcement timing, repeated failures, Keep and Delete. Destroy the disposable state.

### One ten-minute physical iPhone check

Only after the finished site passes automated and laboratory checks, the accessibility owner supplies **one review request** with a direct, unlisted HTTPS link, the steps below, expected speech and a way to report where the first difference occurred. No real inquiry, email, data or account. This uses the agreed physical check, not permission to access the person’s phone. The crew preconfigures a scripted local-equivalent trial service on a short-lived public preview, with prepared draft data, all made up, delayed responses, outage, reconnection, a reset between scenarios and fake mail. Keep its controls out of public assets. Trial controls and steps must not require the visitor to change system networking or supply contact details.

1. **0–1 min.** Open the link in Safari. Explain how to turn VoiceOver on and off with Siri or the configured shortcut. Swipe right for next, left for previous and double-tap to activate. Confirm Home’s heading, one artwork description and the plain service links.
2. **1–3 min.** Activate Get started. Expect the fixed question and private AI summary disclosure before the message box. Send the prepared harmless example. Hear sent once, then the waiting line, then one whole answer, with focus still at the box.
3. **3–5 min.** Use the prepared unsent example. The preview drops chat while focus is in the box. Hear the form field, its intact words and the offline explanation once. Let it return automatically and listen for the delayed return line and one missed reply.
4. **5–7 min.** In the second interruption move deliberately into the empty name field. It must not disappear when chat returns. Activate Send with invalid fields; hear the first fix. Use the supplied safe filled example for the next Send. Hear failure once; the draft and Send remain.
5. **7–9 min.** Reopen the prepared chat from the same link. Choose Delete this chat: hear what stays before Keep. Keep returns focus. Confirm on a second attempt. Expect the empty box and then one deletion announcement.
6. **9–10 min.** Restore the previous VoiceOver setting. Record pass or the first missing, doubled or clipped line, changed focus or lost word on that card. Crew removes trial data, fixes any miss and repeats affected steps before release.
