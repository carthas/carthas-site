# UC-06 Write an email instead
Who: visitor
Starts when: the person wants to write from their own mail program
Ends when: an empty email to Carthas is open
Works offline: no; the address itself can be read on any page already open

## Main path
| Step | Person does | App does | Screen | State |
| --- | --- | --- | --- | --- |
| UC-06.1 | opens Contact | shows the email address under the chat, or under the form | contact | empty |
| UC-06.2 | follows the address | asks the device to open its mail program with the address filled in | contact | empty |

## Other paths
| Path | Leaves at | Because | What happens | Ends on |
| --- | --- | --- | --- | --- |
| UC-06.a | UC-06.1 | is on another page | every page has the address in its footer | home |
| UC-06.b | UC-06.2 | cannot open it: the device has no mail program | nothing opens; the address is plain text and can be copied | contact |
| UC-06.c | UC-06.2 | cancels: closes the mail program | the page is still there as it was | contact |
| UC-06.d | UC-06.2 | uses back on a phone | returns from the mail program to the page | contact |

## Also answered
- No connection: the mail program keeps the email and sends it later. That is outside the site.
- Closed halfway: nothing is kept but the theme pick, and the next visit starts at the address opened. Nothing was at stake.
- Doing it twice: opens a second empty email.
- First time and hundredth: the same. This path stores no visitor identity.
