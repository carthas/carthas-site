# UC-03 Arrive on a case study from a search
Who: visitor
Starts when: the visitor opens a search result
Ends when: the visitor is on Contact, or has read the page
Works offline: no; a page needs a connection, and the browser shows its own page without one

## Main path
| Step | Person does | App does | Screen | State |
| --- | --- | --- | --- | --- |
| UC-03.1 | opens a search result | shows the case study, which makes sense with no other page read first | case-study | full |
| UC-03.2 | follows Get started | shows the chat, or the form when the chat is offline | contact | empty |

## Other paths
| Path | Leaves at | Because | What happens | Ends on |
| --- | --- | --- | --- | --- |
| UC-03.a | UC-03.1 | follows the brand or a menu link | opens that page | home |
| UC-03.b | UC-03.1 | the project has no measured number | leaves out the numbers; the title still names the problem solved | case-study |
| UC-03.c | UC-03.1 | cancels: it is not what they looked for | goes back to the search | leaves the site |
| UC-03.d | UC-03.2 | goes back | returns to the case study; uses the browser’s back button; nothing is lost, because nothing was typed | case-study |
| UC-03.e | UC-03.1 | there is no connection when the next page is opened | the browser shows its own page; Back returns to the page before, and trying again opens the next one | case-study |
| UC-03.f | UC-03.1 | the address no longer exists | shows Page not found; UC-10 goes on from there | not-found |
| UC-03.g | UC-03.1 | wants to install the app that the page is about | reads under the title that it is not in an app store, and who did not make it | case-study |

## Also answered
- Closed halfway: nothing is kept but the theme pick, and the next visit starts at the address opened. Nothing was at stake.
- Doing it twice: opening a page again changes nothing.
- First time and hundredth: the same. This path stores no visitor identity.
