# UC-05 Send a message by form
Who: owner, or any visitor
Starts when: the person opens Contact and the chat is offline, or scripts are off
Ends when: the message is in the Carthas inbox and the person has seen Message sent
Works offline: no; a page needs a connection, and the browser shows its own page without one. Words already typed stay in the open page

## Main path
| Step | Person does | App does | Screen | State |
| --- | --- | --- | --- | --- |
| UC-05.1 | opens Contact | shows the prompts, the empty form, the reply promise and the email address | contact | offline |
| UC-05.2 | fills in name, email and message | keeps what is typed in the page only | contact | offline |
| UC-05.3 | presses Send | passes the message to the inbox, then opens the confirmation | contact | offline |
| UC-05.4 | reads the confirmation | says the message arrived and when a reply comes | contact-sent | full |

## Other paths
| Path | Leaves at | Because | What happens | Ends on |
| --- | --- | --- | --- | --- |
| UC-05.a | UC-05.3 | a field is empty, or the email has no @ | with scripts, put a line beside each wrong field and focus the first; without, the browser points to the field. Send nothing and lose no words | contact |
| UC-05.b | UC-05.3 | the form’s own check refuses a field the browser let through | with scripts keep all words, announce contact.send-problem once, keep focus and offer retry or email. Without scripts return the filled failure page with the wrong field focused | contact-failed |
| UC-05.c | UC-05.3 | too many messages came from one connection in a short time | with scripts keep all words, announce contact.send-problem once, keep focus and offer retry or email. Without scripts return the filled failure page with a retry and email, not the cause | contact-failed |
| UC-05.d | UC-05.3 | the mail service fails or takes over 5 s | with scripts keep all words, announce contact.send-problem once, keep focus and offer retry or email. Without scripts return the filled failure page with a retry and email, not the cause | contact-failed |
| UC-05.e | UC-05.3 | there is no connection | with scripts keep all words on Contact and say sending is offline once. Without scripts Back from the browser error restores the form | contact |
| UC-05.f | UC-05.3 | the form’s program itself cannot run | with scripts keep every word on Contact with one Send failure. Otherwise the wrapper returns Message not sent; if it never starts, Back from the host error restores the form | contact |
| UC-05.g | UC-05.3 | a robot filled the hidden field | shows the same confirmation and sends nothing, so the robot learns nothing | contact-sent |
| UC-05.h | UC-05.3 | presses Send again before the answer comes | with scripts keep one send in flight and retry unchanged words with the same id. Otherwise the last response wins and mail can arrive twice | contact-sent |
| UC-05.i | UC-05.2 | cancels: leaves the page with words typed | nothing is sent; the browser may still hold the words if they come back | leaves the site |
| UC-05.j | UC-05.4 | goes back | returns to the form; the message is not sent again unless they press Send | contact |
| UC-05.k | UC-05.4 | reloads the confirmation | shows it again and sends nothing | contact-sent |

## Also answered
- Closed halfway: nothing typed is stored by the site. A phone that drops the tab may lose the words; the browser decides, and the site adds no script to change it.
- Send again on Message not sent takes the same paths as Send.
- Reloading Message not sent makes the browser ask before it sends again.
- First time and hundredth: the same. The site remembers no sender.
- The confirmation opened by its address, with no message sent, shows the same words. It is linked from nowhere and kept out of search.
- Paths b, c and d name the native POST destination. With scripts, all three end on contact.offline-not-sent; no page navigation.
