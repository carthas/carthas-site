# The form

The form posts to `/api/contact` with and without scripts. One TypeScript program answers it. The page's script uses the same file for the rules of the fields, so both say the same about a wrong email address.

| Step | What happens |
| --- | --- |
| 1 | The program reads at most 20 KB: name (up to 120 characters), email (up to 254), message (up to 4,000) and the hidden field. It reads only a form that the browser says comes from the site, and answers any other with status 403. So does a form sent to any address but carthas.com, such as a preview |
| 2 | A filled hidden field: shows Message sent and sends nothing |
| 3 | A field is missing or wrong: answers with Message not sent, the field's name and every word still in place (status 422) |
| 4 | Sends one mail to the owner's own confirmed address. A reply goes to the visitor's address |
| 5 | Accepted: goes to `/contact/sent/` (status 303), so a reload sends nothing again |
| 6 | Refused or slower than 5 seconds: Message not sent, saying that sending is offline, with every word and Send again (status 503) |

Yes, the program can answer with the visitor's words still filled in: measured, a 3,900-character message came back whole. The code itself needs 0.05 ms of processor time for that; with the local tool's own work it is about 3 ms. The words are escaped, so markup stays plain text.
The form posts as `multipart/form-data`, in which a letter outside English takes two or three bytes instead of up to nine. So the longest allowed message always fits in 20 KB. Both forms put the hidden field first so a cut inside a long message leaves the other fields readable. The program returns the words it could read. If the cut breaks the closing line of the form, the fields can come back empty. The browser's Back still has the original words.
A browser from before 2023 with scripts off may not say where the form comes from. It gets that 403 as an empty page. Back returns its words, and the address below the form still works.
The form keeps no copy. The mail is the only one, and a mail that is not accepted is a message that the visitor is told about.

## A failed Send with scripts on

Use `contact.send` and `offline-not-sent` from the states plan. Point out incomplete fields before sending. After validation, no answer within 8 seconds, too many messages, failed mail (including the 5-second timeout), or any other refusal or answer without the site’s mark keeps every word on Contact. Show `contact.send-problem` once per failure, without moving focus. Send again reuses the id for the same message, and the program sends no second mail for it. It counts messages and remembers ids in memory only, so each running copy of the program does so on its own. The separate failure page is for a browser without scripts. Its form has no id, so a mail that was only late can arrive a second time after Send again there. The form never calls the Carthas guide.

## When the program cannot start at all

| Why | With scripts on | With scripts off |
| --- | --- | --- |
| The chat store fails | Does not matter: the form does not use it | The same |
| The form's program fails or takes too long | The page stays, says that sending is offline and keeps every word | The program's outer part catches it and answers with Message not sent |
| Cloudflare does not start it: 100,000 requests were used up that day, or Cloudflare itself has trouble | The same: the page stays and keeps every word | Cloudflare's own error page. Back returns to the form with the words in it |

The last cell is the one gap. Cloudflare allows its error pages to be replaced from the Pro plan on, $20 a month billed yearly. The plan does not buy it.
With scripts on, the script takes any answer that lacks the site's own mark as offline, so no page of Cloudflare's is ever shown.

## If it needs more than 10 ms

The first preview version posts 50 form messages and reports the highest processor time. Up to 10 ms, the form stays here.
Above it, the hosting fallback holds: AWS Lambda at $0, which changes the form's address, the security policy's `form-action` and one sentence on the privacy page. The chat stays on Cloudflare, because Lambda cannot keep connections open alone.
Lambda runs the same TypeScript after one build step. Its newest Node.js version is supported until April 2029.
