# UC-01 Decide from Home to get started
Who: owner
Starts when: the owner opens carthas.com from a referral, LinkedIn or a search
Ends when: the owner is on Contact
Works offline: no; a page needs a connection, and the browser shows its own page without one

## Main path
| Step | Person does | App does | Screen | State |
| --- | --- | --- | --- | --- |
| UC-01.1 | opens carthas.com | shows what Carthas does for them, Silk current, the two services and See our work | home | full |
| UC-01.2 | follows See our work | lists the projects, LessWrong Reader first | work | full |
| UC-01.3 | follows LessWrong Reader | shows the problem, what was built, what changed and what it means for a team | case-study | full |
| UC-01.4 | follows Get started under the closing question | shows the prompts with the chat, or with the form when the chat is offline | contact | empty |

## Other paths
| Path | Leaves at | Because | What happens | Ends on |
| --- | --- | --- | --- | --- |
| UC-01.a | UC-01.1 | follows Get started at the top, or under the closing question | opens Contact at once, one click from arrival | contact |
| UC-01.b | UC-01.1 | follows a service statement | opens Services at that service; UC-04 goes on from there | services |
| UC-01.c | UC-01.2 | follows Home inspection app | shows what it is planned to do, marked In planning, with Get started at the end | project-preview |
| UC-01.d | UC-01.3 | cancels: decides against it | closes the tab; nothing was typed and nothing is kept | leaves the site |
| UC-01.e | UC-01.3 | goes back | returns to Work at the place they left; uses the browser’s back button; nothing is lost, because nothing was typed | work |
| UC-01.f | UC-01.1 | there is no connection when the next page is opened | the browser shows its own page; Back returns to the page before, and trying again opens the next one | home |
| UC-01.h | UC-01.1 | the device asks for less motion | draws Silk current still and hides the pause control | home |
| UC-01.i | UC-01.3 | later, a permitted whole screen does not load | its description and its caption stand in its place, and the page still makes sense | case-study |

## Also answered
- Closed halfway: nothing is kept but the theme pick, and the next visit starts at the address opened. Nothing was at stake.
- Doing it twice: opening a page again changes nothing.
- First time and hundredth: the same. This path stores no visitor identity.
- This is three clicks from arrival to the chat or the form; Get started on Home takes one.
