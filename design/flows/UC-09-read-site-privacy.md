# UC-09 See what the site counts
Who: visitor
Starts when: the visitor follows Privacy in the footer
Ends when: they know what is counted and stored
Works offline: no; a page needs a connection, and the browser shows its own page without one

## Main path
| Step | Person does | App does | Screen | State |
| --- | --- | --- | --- | --- |
| UC-09.1 | follows Privacy in the footer of any page | leads to the statement | home | full |
| UC-09.2 | reads the statement | says what is counted, stored and passed on, and since when | privacy | full |

## Other paths
| Path | Leaves at | Because | What happens | Ends on |
| --- | --- | --- | --- | --- |
| UC-09.a | UC-09.2 | has a question | follows the address, which opens the mail program | privacy |
| UC-09.b | UC-09.2 | cancels | closes the tab; nothing was typed | leaves the site |
| UC-09.c | UC-09.2 | goes back | returns to the page they came from | home |
| UC-09.d | UC-09.1 | there is no connection when the next page is opened | the browser shows its own page; Back returns to the page before, and trying again opens the next one | home |

## Also answered
- Closed halfway: nothing is kept but the theme pick, and the next visit starts at the address opened. Nothing was at stake.
- Doing it twice: opening a page again changes nothing.
- First time and hundredth: the same. This path stores no visitor identity.
