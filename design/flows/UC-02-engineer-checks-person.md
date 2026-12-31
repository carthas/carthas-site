# UC-02 Check the person behind Carthas
Who: engineer
Starts when: the engineer opens carthas.com from a profile or an application
Ends when: the engineer is on Contact, or has the email address
Works offline: no; a page needs a connection, and the browser shows its own page without one

## Main path
| Step | Person does | App does | Screen | State |
| --- | --- | --- | --- | --- |
| UC-02.1 | opens carthas.com | shows Home | home | full |
| UC-02.2 | follows About in the menu | shows the person, their skills and the work under each skill | about | full |
| UC-02.3 | follows a case study under a skill | shows what was built, the diagram and the decisions | case-study | full |
| UC-02.4 | follows Get started | shows the chat, or the form when the chat is offline | contact | empty |

## Other paths
| Path | Leaves at | Because | What happens | Ends on |
| --- | --- | --- | --- | --- |
| UC-02.a | UC-02.2 | follows GitHub or LinkedIn | opens that profile in the same tab; Back returns to About | about |
| UC-02.b | UC-02.2 | no profile address was given | leaves out that link | about |
| UC-02.c | UC-02.3 | follows the next case study | opens it; the last one leads to the first | case-study |
| UC-02.d | UC-02.2 | cancels: has seen enough | closes the tab; nothing was typed and nothing is kept | leaves the site |
| UC-02.e | UC-02.3 | goes back | returns to About at the place they left; uses the browser’s back button; nothing is lost, because nothing was typed | about |
| UC-02.f | UC-02.2 | there is no connection when the next page is opened | the browser shows its own page; Back returns to the page before, and trying again opens the next one | about |
| UC-02.g | UC-02.2 | the profile was deleted or renamed | the other site shows its own page; Back returns to About, and the monthly link check reports it | about |
| UC-02.h | UC-02.3 | doubts a number | reads the line under the numbers, which says when and how they were measured | case-study |

## Also answered
- Closed halfway: nothing is kept but the theme pick, and the next visit starts at the address opened. Nothing was at stake.
- Doing it twice: opening a page again changes nothing.
- First time and hundredth: the same. This path stores no visitor identity.
- This is three clicks from arrival to the chat or the form.
