# How the site speaks

Seven rules for every word on carthas.com. `en.csv` follows them, and `tools/check_copy.py` checks the ones a program can.

| Rule | Write | Not |
| --- | --- | --- |
| 1. Start with the owner's work, not with technology | Someone types it into a spreadsheet, then into an invoice | We offer cross-platform data solutions |
| 2. “We” is Carthas, “you” is the reader. Never “I”, except when the Carthas guide speaks for itself | We reply within two business days. | I will get back to you |
| 3. Claim only what is real: say whose project it is, what is still a plan and how a number was measured | This is a plan. Nothing works yet. | Coming soon |
| 4. One fact in a sentence, at most 25 words, in words an owner uses at work | We build in milestones. | Our agile, iterative methodology |
| 5. One word for each thing, from the glossary | summary, recap, offline, In planning | transcript, digest, unavailable, beta |
| 6. When something fails, say that the words are safe and what to do. Never the cause | Sending is offline. Your words are still here. Send again or email us. | Error: request timed out |
| 7. A button says what it does | Delete, Keep, Send | OK, Submit |

## Small things

- No exclamation marks. Curly quotation marks and apostrophes.
- We’ll is fine. A negative is written out: do not, cannot, is not. A missed “n’t” turns a sentence around.
- Dates: December 29, 2026. Times: 2:05 PM. A line that a program reads out never has a shortened month.
- Numbers of a project stand with the day and the way they were measured.
- Home's sentences end with a period. Page titles, headings and buttons elsewhere do not, except a question.
- An everyday example, such as the order on Services, is never told as if it had been a client.
- The Carthas guide's own answers follow rules 1 to 5. Only the closing line after a confirmed recap with a reply address promises a reply.

## The columns of en.csv

`key,kind,text,plural,max_length,placeholders,longest_example,notes`

- A key is the element's id. A part of an element adds a word, such as `services.how-plan.name`. Shared words start with `common.`, the page's title and description with `<screen>.screen.`, and mails to the owner with `mail.`.
- `max_length` counts the text with its longest example. Words that are only spoken have no limit.
- A note that starts with “Later, not at launch” marks words that wait for the Carthas app or for pictures of an app.
- An element without a row of its own stands in `copy/words-elsewhere.csv`: it uses a shared key, or shows a project's own words.
