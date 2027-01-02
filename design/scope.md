# Scope: carthas.com

The company site of Carthas, a software company of one person. It replaces the canvas web app at the same address.
Look and words of Home: the One column page, approved on December 26, 2026, except that one link, See our work, replaces its two projects.

## Who uses it, and where

- **Owner**: runs a business whose team loses time to spreadsheets, paper or retyping, and wants custom software to fix it. Needs no technical knowledge. Arrives from a referral, LinkedIn or a search, mostly on a phone. The site is written for them first.
- **Engineer**: checks the person behind Carthas before hiring or working with them. Reads About and the case studies.
- **App user**: has one of the Carthas apps and needs help or its privacy policy. Arrives from a store or from inside the app.
- **Visitor**: anyone at all, when it does not matter which of the three.

- **Answerer**: the person behind Carthas. Is notified when a chat begins, gets a summary of it, and can join it from the Carthas app on their phone, never on this site. That app has its own plan.

Nobody signs in. Nobody else reviews, approves or administers anything on the site; pages change through the repository.

## Version 1 does

- Says what Carthas does for an owner, in one short Home.
- Shows each project: working ones as case studies, those in planning as short previews.
- Explains the two services, how the work runs and who it fits.
- Introduces the person, their skills and the work that proves them.
- Holds a live chat on Contact. The Carthas guide asks fixed questions in English. The answerer gets the visitor’s current answers by topic, in their own words; the answerer can join only after pairing is available. When the chat is offline, a form that needs no script takes the message. The email address is always shown.
- Says what it counts and stores.
- Follows the device's light or dark setting, and lets the visitor switch.

At launch it has 10 pages people look for: Home, Work, three project pages, Services, About, Contact, Privacy and Page not found.
Two more answer the form: Message sent and Message not sent.
Contact has two looks only: the chat, or offline, which is the form. Until the Carthas app works, notices and summaries go to the Carthas inbox, and nobody can join a chat.
Three page kinds wait for the first app: its privacy policy and support pages are published before that app is sent for store review, and Apps appears once an app is in a store.

## Version 1 leaves out

| Left out | Why |
| --- | --- |
| Clients, testimonials, client results | There are none to show. The site claims nothing that is not real. |
| Prices | Whole-stack work varies too much for one number. Services describes paid planning and an estimate, without contractual guarantees. |
| A writing section | An empty one looks abandoned. `/notes/` stays free. |
| Projects on Home | The owner of the site chose one link, See our work, instead. |
| Proof numbers and How we work on Home | The approved Home has neither. Numbers sit on each case study; How we work sits on Services. |
| Other projects | Only the three projects below belong on Work. |
| Search, accounts, comments, booking, newsletter | No person above needs one. |
| A chat button on every page | Every page leads to Contact in one click, and the approved Home has no such button. |
| Whether the answerer is there, delivery marks, error messages in the chat | The chat is open or offline, and nothing else, so it never looks faulty. |
| Files and pictures in the chat | An email can carry them. |
| A copy that works offline | It needs a script. The browser's own page shows instead. |
| Other languages | English only. |

## Platforms, sizes and languages

- The two newest major versions of Chrome, Edge, Safari and Firefox, on phone and desktop.
- Widths: 320, 390, 768, 1040, 1440 and 1920 pixels. No sideways scrolling at 320 pixels, or at 200% zoom.
- Light and dark. Every page works with scripts off; the theme switch is then hidden and Contact shows the form.
- Inline theme switch on every page. Only Home adds the inline motion loader and its late file; only Contact adds the chat. Cloudflare injects the separate visit counter where eligible. No cookie is set.
- No JavaScript is written by hand. The theme switch is written in TypeScript, as are Silk current and the chat. All are compiled for the browser. TypeScript is type-checked before a build is accepted.
- English. Dates read December 26, 2026.

## Content the pages are built from

`elements.csv` names these fields. The English deck and structured records supply every page. Keep each project in `content/work/<slug>/index.json`, including an ISO date for `measured_on` when applicable. Keep each app in `content/apps/<slug>/index.json`, with an ISO date for `privacy_date`. No page needs Markdown or a markup parser.

| Thing | Fields |
| --- | --- |
| project | name, slug, title, description, order, status (`working` or `in-planning`), ownership, availability, problem (one line), problem_text, measured_on, measured_note, numbers[] (value, label, how), limits, diagram, diagram_text, pictures[] (file, file_dark, alt, caption), decisions[] (heading, reason), result, meaning, stack[], planned[], planned_close, source_url |
| app | name, slug, purpose, listed, app_store_url, google_play_url, collects, goes_to, delete, questions[] (question, answer), devices, privacy_date |
| person | name, silk mark at opening; optional later photo |
| site | email, support_email, github_url, linkedin_url, privacy_date |
| message | name, email, text, website (always empty for a person), failure. Never stored by the site and never logged |
| chat | id, messages[] (id, who, text, time), draft, summary. Kept by the chat service until the answerer deletes the conversation, summary included, or the visitor deletes its messages; a summary already written then stays. Nothing is deleted because of its age. Once the Carthas app works, the phone holds summaries and a local copy of the newest 2,500 chats. The browser keeps a random key and pending deletion intent until confirmed. Browser storage eviction may break continuity |

Rules the build checks:

- Project order: LessWrong Reader, Home check-up app, Carthas app. Work keeps it. Home names no project.
- A project with status `in-planning` uses `project-preview` and has no numbers, result or stack.
- Keep the Carthas app `in-planning` until it can join a chat. A verified case study can then replace the preview at the same address.
- An alert on the phone carries the first words of the visitor, encrypted so that only the paired phone of the answerer can open them. Apple and Google pass it on; they learn when it was sent and its fixed line, such as “A chat began”, and cannot read the words.
- Both In planning previews open with Work. No company, image or identifying fact in the check-up preview, files, metadata or history. A later case study requires separate consent.
- `/apps/` and the footer's Apps link are built only when at least one app has `listed: true`. There is no page at `/apps/<app>/`; that address answers with not-found.

- A number has a value, a label and the way it was measured, and the page says on which day.
- A case study claims only what works in the project's main version on the day it is published. A picture shows that version, with made-up people and text.
- A picture shows no art that belongs to someone else, unless they have agreed.
- Every project keeps these lengths, in characters:

| Field | At most | Field | At most |
| --- | --- | --- | --- |
| title | 50 | decisions[] | 2 to 6 |
| description | 70 to 160 | decisions[].heading | 45 |
| ownership, availability | 90 | decisions[].reason | 220 |
| problem | 75 | pictures[] | 3 |
| problem_text, limits, result, meaning | 420 | pictures[].caption | 70 |
| numbers[] | 1 to 3 | pictures[].alt | 220 |
| numbers[].value | 8 | stack[] | 8 |
| numbers[].label | 70 | planned[] | 2 to 4, each 100 |

The page title adds the site name. The reader has exactly the four decisions in its project record. The later gallery, if cleared, uses whole screens. A missing gallery leaves no gap. Test late and missing assets only when that variant is enabled. `numbers[].how` is for remeasurement, not public page text.

## Glossary

One word for each thing. Ids in the other files use these words.

| Word | Meaning | Do not say |
| --- | --- | --- |
| Carthas | The company | the agency, the studio |
| custom software | What Carthas builds | custom apps, solutions |
| See our work | The link on Home that leads to Work | portfolio, selected work |
| Get started | The button that leads to Contact, and the title of that page | Get in touch, Contact us, Hire us |
| Contact | The page's name in the menu | Get in touch |
| project | Anything listed on Work | product, portfolio piece |
| case study | The page of a working project | write-up, success story |
| project preview | The page of a project in planning | case study, coming soon |
| In planning | The status of a project that does not work yet | coming soon, beta |
| our own project | A project made for Carthas itself, not for a client | client work |
| service | One of the two things Carthas offers, stated on Home and explained on Services | offering, solution |
| How we work | The three steps plan, build and run | process, methodology |
| message | What a person writes in the chat or sends through the form | inquiry, lead, ticket |
| chat | The live conversation on Contact | live support, messenger, bot |
| conversation | All messages of one chat | thread, session, ticket |
| Carthas guide | The program that answers first in the chat | bot, chatbot, assistant |
| recap | What the Carthas guide repeats to the visitor to correct or confirm | summary |
| milestone | One part of a build that ends with something to try | sprint |
| summary | Private list of the visitor’s current answers by topic after a chat | recap, transcript, lead |
| joined | The answerer has entered the chat | took over, escalated |
| offline | The chat cannot be used now, whatever the cause | error, unavailable, disconnected |
| Carthas app | The app on the phone of the answerer, for notices, summaries and joining | companion app, admin app |
| form | The fields shown when the chat is offline | contact widget |
| numbers | The measured values at the top of a case study | metrics, stats, KPIs |
| without signal | An app working with no connection | offline mode, offline-first |
| listed | Marks an app that is in a store | live, launched |
| hall | The picture on Home that holds the diamond C | hero |
| Silk current | The moving part of the hall | animation, effect |
| theme | Light or dark | mode, skin |
| owner, engineer, app user, visitor | The people above | lead, prospect, user |
| complete copy | A download with every essay in it | full sync, cached version |
| check | A test that runs on every change | QA, unit test |
| What this means for a team | The part of a case study that speaks to a business owner | takeaways, key learnings |
