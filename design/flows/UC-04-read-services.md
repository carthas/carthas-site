# UC-04 See whether a service fits
Who: owner
Starts when: the owner follows a service statement on Home, or Services in the menu
Ends when: the owner is on Contact, or knows it does not fit
Works offline: no; a page needs a connection, and the browser shows its own page without one

## Main path
| Step | Person does | App does | Screen | State |
| --- | --- | --- | --- | --- |
| UC-04.1 | follows a service statement on Home | leads to that service | home | full |
| UC-04.2 | reads Services | shows the problem, how it is fixed, what is built, How we work, who it fits and who it does not | services | full |
| UC-04.3 | follows Get started | shows the chat, or the form when the chat is offline | contact | empty |

## Other paths
| Path | Leaves at | Because | What happens | Ends on |
| --- | --- | --- | --- | --- |
| UC-04.a | UC-04.2 | opens Services from the menu | shows the page from its top | services |
| UC-04.b | UC-04.2 | cancels: it does not fit them | closes the tab, having been told so before writing a message | leaves the site |
| UC-04.c | UC-04.3 | goes back | returns to Services at the place they left; uses the browser’s back button; nothing is lost, because nothing was typed | services |
| UC-04.d | UC-04.2 | follows the email address | opens the mail program; UC-06 goes on from there | services |
| UC-04.e | UC-04.2 | there is no connection when the next page is opened | the browser shows its own page; Back returns to the page before, and trying again opens the next one | services |

## Also answered
- Closed halfway: nothing is kept but the theme pick, and the next visit starts at the address opened. Nothing was at stake.
- Doing it twice: opening a page again changes nothing.
- First time and hundredth: the same. This path stores no visitor identity.
