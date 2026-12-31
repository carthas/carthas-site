# UC-08 Read an app’s privacy policy
Who: app user
Starts when: the app user, or a store reviewer, follows Privacy policy in a store or inside the app
Ends when: they know what the app collects and how to have it deleted
Works offline: no; a page needs a connection, and the browser shows its own page without one

## Main path
| Step | Person does | App does | Screen | State |
| --- | --- | --- | --- | --- |
| UC-08.1 | follows Privacy policy in the store | shows what is collected, where it goes, how to delete it and since when this holds | app-privacy | full |

## Other paths
| Path | Leaves at | Because | What happens | Ends on |
| --- | --- | --- | --- | --- |
| UC-08.a | UC-08.1 | wants something deleted | follows the address, which opens the mail program | app-privacy |
| UC-08.b | UC-08.1 | cancels | closes the tab; nothing was typed | leaves the site |
| UC-08.c | UC-08.1 | goes back | returns to the store or the app | leaves the site |
| UC-08.d | UC-08.1 | there is no connection when the next page is opened | the browser shows its own page; Back returns to the page before, and trying again opens the next one | app-privacy |
| UC-08.e | UC-08.1 | the app’s address does not exist | shows Page not found | not-found |

## Also answered
- Not at launch: published before the app is sent for store review.
- Closed halfway: nothing is kept but the theme pick, and the next visit starts at the address opened. Nothing was at stake.
- Doing it twice: opening a page again changes nothing.
- First time and hundredth: the same. This path stores no visitor identity.
