# UC-16 Come back to a conversation
Who: owner, or any visitor
Starts when: a person who has chatted opens Contact again in the same browser
Ends when: the person has read on or written more
Works offline: no; without a connection the page shows the form and says the chat is offline

## Main path
| Step | Person does | App does | Screen | State |
| --- | --- | --- | --- | --- |
| UC-16.1 | opens Contact | shows the earlier messages with anything written since | contact | full |
| UC-16.2 | writes more | goes on in the same conversation; the summary is updated | contact | full |

## Other paths
| Path | Leaves at | Because | What happens | Ends on |
| --- | --- | --- | --- | --- |
| UC-16.a | UC-16.1 | the answerer replied by email instead | that is outside the site; the conversation stays as it was | contact |
| UC-16.b | UC-16.1 | uses another browser or phone | starts an empty chat, because the site knows no visitor | contact |
| UC-16.c | UC-16.1 | the conversation was deleted, by them or by the answerer | starts empty on a fresh visit. With an old key and a pending deletion, require a confirmed outcome first, even after 60 days. Verified erasure alone says nothing about who deleted. Preserve an entered form until reopened | contact |
| UC-16.d | UC-16.1 | the chat cannot connect | shows the form with the line that the chat is offline; the conversation shows again next time | contact |
| UC-16.e | UC-16.2 | cancels: leaves without writing | nothing changes; the conversation stays until one of them deletes it | leaves the site |
| UC-16.f | UC-16.2 | goes back | returns to the page before; the conversation is kept | home |
| UC-16.g | UC-16.1 | the browser no longer has the id: Safari deletes it after 7 days of use without a visit, and anyone can clear it | starts an empty chat with the greeting and says nothing of the earlier one; the answerer still has that conversation, and the person can ask by email to have it deleted | contact |

## Also answered
- On a shared computer, Delete this chat removes the messages, and a summary already written stays with the answerer. Contact says so beside the control.
- A conversation has no last day. It is there for as long as it is kept and the browser still has its id.
- Doing it twice: opening Contact again shows the same conversation.
