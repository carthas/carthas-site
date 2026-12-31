# UC-13 Look through the projects
Who: visitor
Starts when: the visitor follows Work in the menu
Ends when: the visitor has opened a project
Works offline: no; a page needs a connection, and the browser shows its own page without one

## Main path
| Step | Person does | App does | Screen | State |
| --- | --- | --- | --- | --- |
| UC-13.1 | follows Work in the menu | lists each project with the problem it solves and a number or its status | work | full |
| UC-13.2 | follows a project | shows its case study | case-study | full |

## Other paths
| Path | Leaves at | Because | What happens | Ends on |
| --- | --- | --- | --- | --- |
| UC-13.a | UC-13.2 | follows a project in planning | shows its preview, marked In planning, with no number and no result | project-preview |
| UC-13.b | UC-13.1 | a project has no measured number | shows its name and problem only | work |
| UC-13.c | UC-13.1 | cancels | closes the tab | leaves the site |
| UC-13.d | UC-13.2 | goes back | returns to Work at the place they left; uses the browser’s back button; nothing is lost, because nothing was typed | work |
| UC-13.e | UC-13.1 | there is no connection when the next page is opened | the browser shows its own page; Back returns to the page before, and trying again opens the next one | work |

## Also answered
- Closed halfway: nothing is kept but the theme pick, and the next visit starts at the address opened. Nothing was at stake.
- Doing it twice: opening a page again changes nothing.
- First time and hundredth: the same. This path stores no visitor identity.
- Work with no project at all cannot happen: the build stops when no project is published.
