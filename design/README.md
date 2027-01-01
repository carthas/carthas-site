# Carthas website hand-off

Start with [scope and vocabulary](scope.md), [decisions](decisions.md) and the [ordered build plan](build-plan.csv). No site, live data or deployed reference is in this folder. Open [the linked prototype](mockups/prototype/index.html) from disk. Send, retry, Keep, Delete, theme and playback are links between fixed examples: no data is stored, submitted or carried across pages. External profiles and mail links are real destinations. Do not send test mail. The store app, timings, conversations and policy dates are examples. Set the actual effective date on publication.

## Inventory and check results

The checks below verify a design, not a running implementation. `tools/check` checks the current files and reports failures with rule and location. A picture is never evidence of service delivery, motion, speech, privacy compliance, browser performance or device support.

| Item | Authoritative files | What passes the design checks |
| --- | --- | --- |
| 1. Journeys | `flows/` | 17 use cases, 129 paths including cancellation, Back and failure |
| 2. Pages and navigation | `screens.csv`, `elements.csv`, `navigation.csv`, [map](navigation-map.svg) | 14 layouts, 300 elements in reading order, 169 ways in or out |
| 3. Words | `copy/`, `content/work/` | English only, 281 rows, 277 keys including both plurals; three projects |
| 4. Tokens | `tokens/`, `tools/theme.ts` | Resolved base, light and dark roles, contrast pairs and generated outputs |
| 5. Components | `components.csv`, `components/` | 33 components, 452 rows, 119 visible states in both themes, two components intentionally invisible |
| 6. Drawings | `mockups/` | 57 states in the linked prototype, measured in three engines, six widths and two themes |
| 7. Assets | `assets.csv`, `assets/` | 19 declared sources with rights, usage and exports |
| 8. States | `states.csv` | 155 rows, 57 possible, reasons for exclusions |
| 9. Input and motion | `interactions.csv`, `motion.csv`, [Silk current](silk.md) | 327 events, 15 named movements with reduced forms |
| 10. Accessibility | `accessibility.csv`, [targets](accessibility.md) | 300 spoken rows; labels, roles, order and press areas |
| 11. Acceptance | `criteria.csv`, [testing instructions](acceptance.md) | 737 criteria, 640 every change, 97 release or specified stage |
| 12. Visual comparison | `criteria.csv`, [comparison by eye](acceptance.md#visual-comparisons) | 46 of the criteria name the 51 guide drawings, each once. `tools/render` draws them; Git ignores them. No pixel comparison and no saved screenshots of the site |

The service specifications and shared phone protocol live in `contact/`. The website owns that contract. There is no phone build here. `build-plan.csv` lists prerequisites, not permissions. The static site uses Astro components, the English deck and JSON project records. See the [repository instructions](../README.md) for the local build and preview. Its `covers` column assigns every page, component, use case and the cross-site suite once. Read the staged rows even if the work is not eligible yet. For the staged gallery and optional portrait the neutral geometry checks size and placement only. Use no private art or real personal data to exercise those variants. A later change must supply authorized media, new descriptions, drawings and review. Publish support and policy pages before store review; only the Apps index and footer link wait for a listing.

## Reproduce from the repository root

Use Python 3.14.3, pytest 9.2.0, NumPy 2.6.0 and Python Playwright 1.66.1 with its matching Firefox and WebKit, installed Chrome 159.0.8154.113 and TypeScript 6.0.3 (`tsc` on PATH). The order model uses Node 24.24.0 with built-in TypeScript support. NumPy is for the flash counter and its boundary test. The root `package.json` pins Node, the compiler and the site’s packages. Use a disposable export when checking reproducibility. Build generated files only on that image, and compare before accepting any environment upgrade.

```sh
design/tools/generate
design/tools/render
design/tools/check
python -m pytest -q design/tools
node design/tools/check_order_rules.ts '' 60 6
```

`generate` writes token outputs, the still, navigation map and icon exports. `render` measures the component samples and draws their sheets, then writes the prototype, measures every page state in the three browsers and draws the guides that `criteria.csv` names. It draws no page while a measurement fails, and it saves no measurement of a page. Run it when a change means to alter an appearance. A fresh clone holds no drawings: to look at a guide, set up the repository as its README says and draw just the ones you name. Git ignores the drawings; commit the sources, the prototype and `components/measured.csv`.

```sh
export PATH="$PWD/node_modules/.bin:$PATH"
uv run --locked python design/tools/render.py text-field
uv run --locked python design/tools/render_screens.py --only home
```

Run the phases in order, not side by side. At most six browser pages render concurrently (two per engine for the page set). The component renderer compiles its measurement probe in a temporary folder. No browser script is needed to walk the drawings. `mockups/devices.csv` describes CSS viewports, not physical devices.

The main check uses the Python standard library. Run it and the broken samples on every change. The fixtures in the failure tests are damaged copies of real rows. The seven-rule order model enumerates up to six steps for one conversation, two visitor message ids, two phones (one can hold one request), one copy and restore, minute ticks, and delayed guide turns. It checks eligibility to resume, not delivery, networking, pairing, accounting, free-text search or the effects of a real database. In particular, its success cannot establish the future service's behavior. Replace its model with actual store operations for the service check. Generate the readers from the two contact tables with `python design/tools/make_message_code.py design/contact chat/generated` during the [format build](../README.md#shared-chat-format), not as part of site design generation.

For the moving implementation, follow `acceptance.md`. Export 170 decoded RGB frames of the built page to a NumPy array at CSS scale. Run `python design/tools/measure_flash.py frames.npy --stroke WIDTH` with the measured maximum in CSS pixels. Use `--silk coverage.npy` only for a measured, registered fine-pattern pass. The counter reports the raw, qualified and red peaks, location and last frame; never pass with unmeasured stroke, missing motion or an unqualified exclusion. It does not capture or certify a live site.
