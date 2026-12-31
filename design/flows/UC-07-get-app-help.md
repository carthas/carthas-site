# UC-07 Get help with an app
Who: app user
Starts when: the app user follows Support in a store or inside the app
Ends when: an email to support is open, or the question is answered
Works offline: no; a page needs a connection, and the browser shows its own page without one

## Main path
| Step | Person does | App does | Screen | State |
| --- | --- | --- | --- | --- |
| UC-07.1 | follows Support in the store | shows what the app does, common questions, devices and the support address | app-support | full |
| UC-07.2 | follows the support address | asks the device to open its mail program | app-support | full |

## Other paths
| Path | Leaves at | Because | What happens | Ends on |
| --- | --- | --- | --- | --- |
| UC-07.a | UC-07.1 | finds the answer on the page | needs nothing more | app-support |
| UC-07.b | UC-07.1 | cancels | closes the tab; nothing was typed | leaves the site |
| UC-07.c | UC-07.1 | goes back | returns to the store or the app | leaves the site |
| UC-07.d | UC-07.1 | there is no connection when the next page is opened | the browser shows its own page; Back returns to the page before, and trying again opens the next one | app-support |
| UC-07.e | UC-07.2 | cannot open it: the device has no mail program | the address is plain text and can be copied | app-support |

## Also answered
- Not at launch: these pages are published before the app is sent for store review.
- Closed halfway: nothing is kept but the theme pick, and the next visit starts at the address opened. Nothing was at stake.
- Doing it twice: opening a page again changes nothing.
- First time and hundredth: the same. This path stores no visitor identity.
