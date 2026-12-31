# UC-10 Go on from an address that does not exist
Who: visitor
Starts when: the visitor opens an old or mistyped address
Ends when: the visitor is on a page that exists
Works offline: no; a page needs a connection, and the browser shows its own page without one

## Main path
| Step | Person does | App does | Screen | State |
| --- | --- | --- | --- | --- |
| UC-10.1 | opens an address with no page | says so in one line and offers Home, Work and Contact, with status 404 | not-found | full |
| UC-10.2 | follows Home | shows Home | home | full |

## Other paths
| Path | Leaves at | Because | What happens | Ends on |
| --- | --- | --- | --- | --- |
| UC-10.a | UC-10.1 | follows Work | lists the projects | work |
| UC-10.b | UC-10.1 | follows Contact | shows the chat, or the form when the chat is offline | contact |
| UC-10.c | UC-10.1 | opened /apps/ before any app is listed, or a project that is not published | shows the same page, and does not say what is planned there | not-found |
| UC-10.d | UC-10.1 | typed www, http or no closing slash | the address is corrected before anything shows, and the page they meant opens | home |
| UC-10.e | UC-10.1 | cancels | closes the tab | leaves the site |
| UC-10.f | UC-10.1 | goes back | returns to where the link was | leaves the site |
| UC-10.g | UC-10.1 | there is no connection when the next page is opened | the browser shows its own page; Back returns to the page before, and trying again opens the next one | not-found |

## Also answered
- Closed halfway: nothing is kept but the theme pick, and the next visit starts at the address opened. Nothing was at stake.
- Doing it twice: opening a page again changes nothing.
- First time and hundredth: the same. This path stores no visitor identity.
