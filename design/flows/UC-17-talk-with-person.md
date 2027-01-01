# UC-17 Talk with the person behind Carthas
Who: owner, or any visitor
Starts when: a chat is going on and the answerer chooses to join
Ends when: the person has talked with the answerer
Works offline: no; without a connection the page shows the form and says the chat is offline

## Main path
| Step | Person does | App does | Screen | State |
| --- | --- | --- | --- | --- |
| UC-17.1 | writes with the Carthas guide | goes on as in UC-15 | contact | full |
| UC-17.2 | sees that someone joined | later only: show and speak contact.joined.joined once, cancel unfinished automated work, dots, deadlines and writing speech. Flag the hidden tab title until return | contact | full-joined |
| UC-17.3 | writes and reads | the person’s messages carry their name. The visitor can keep writing or wait, without a reminder or a promise of a reply | contact | full-joined |

## Other paths
| Path | Leaves at | Because | What happens | Ends on |
| --- | --- | --- | --- | --- |
| UC-17.a | UC-17.1 | the answerer does not join | nothing is said about it; UC-15 ends as usual with the summary | contact |
| UC-17.b | UC-17.3 | the answerer explicitly presses Leave | on confirmation show and speak only contact.joined.left once. A pending live turn gets one available guide answer immediately or the offline form if unavailable. Otherwise wait for the next visitor message | contact |
| UC-17.c | UC-17.3 | the visitor’s connection to the service fails | on visitor connection loss try quietly for 10 visible seconds, then show the offline form in place with unsent words. Return automatically with those words only if the visitor neither edited the form nor deliberately entered a field; focus moved by the page does not count | contact |
| UC-17.d | UC-17.3 | cancels: closes the page | the conversation is kept, and the answerer sees that the visitor left | leaves the site |
| UC-17.e | UC-17.3 | goes back | returns to the page before; the conversation is kept | home |

## Also answered
- The answerer joins from the Carthas app only. The site has no page for it.
- Only one line per committed transition, not per reconnect or duplicate call. Phone signal loss, leaving the page, chat end, restore and unpairing do not end a join. An authorized replacement can answer or press Leave.
