# UC-14 Find a Carthas app
Who: visitor
Starts when: the visitor follows Apps in the footer
Ends when: the visitor is in the store
Works offline: no; a page needs a connection, and the browser shows its own page without one

## Main path
| Step | Person does | App does | Screen | State |
| --- | --- | --- | --- | --- |
| UC-14.1 | follows Apps in the footer of any page | leads to the list | home | full |
| UC-14.2 | reads the list | shows each listed app with its purpose, store, support and privacy links | apps | full |
| UC-14.3 | follows a store link | opens the store | apps | full |

## Other paths
| Path | Leaves at | Because | What happens | Ends on |
| --- | --- | --- | --- | --- |
| UC-14.a | UC-14.2 | follows Support | opens that app’s support page | app-support |
| UC-14.b | UC-14.2 | follows Privacy policy | opens that app’s policy | app-privacy |
| UC-14.c | UC-14.3 | the app was deleted from the store | the store shows its own page; Back returns to Apps, and the monthly link check reports it | apps |
| UC-14.d | UC-14.1 | no app is listed yet | there is no Apps link, and its address shows Page not found | not-found |
| UC-14.e | UC-14.2 | cancels | closes the tab | leaves the site |
| UC-14.f | UC-14.3 | goes back | returns to Apps | apps |
| UC-14.g | UC-14.1 | there is no connection when the next page is opened | the browser shows its own page; Back returns to the page before, and trying again opens the next one | home |

## Also answered
- Not at launch: the link and the page arrive with the first app in a store.
- Closed halfway: nothing is kept but the theme pick, and the next visit starts at the address opened. Nothing was at stake.
- Doing it twice: opening a page again changes nothing.
- First time and hundredth: the same. This path stores no visitor identity.
