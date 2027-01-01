# UC-15 Chat with the Carthas guide
Who: owner, or any visitor
Starts when: the person opens Contact and the chat can connect
Ends when: a summary of what the person said has reached the answerer
Works offline: no; without a connection the page shows the form and says the chat is offline

## Main path
| Step | Person does | App does | Screen | State |
| --- | --- | --- | --- | --- |
| UC-15.1 | opens Contact | shows chat with the guide greeting while connecting. Explain the fixed questions and private AI summary | contact | loading |
| UC-15.2 | writes what slows their team down and presses Send | shows three dots and then one whole fixed guide turn. Ask one relevant question at a time. A start notice contains no visitor text | contact | full |
| UC-15.3 | answers the questions | accepts skip, asks for optional name and reply details, then labels and numbers their answers. Change and a displayed number edits that answer. No reply withdraws reply details at any step, even during a join | contact | full |
| UC-15.4 | confirms the recap with a separate yes | thanks them. With email or phone, promise a reply within two business days; otherwise promise nothing. Send the answerer only the validated summary, never a transcript | contact | full |

## Other paths
| Path | Leaves at | Because | What happens | Ends on |
| --- | --- | --- | --- | --- |
| UC-15.a | UC-15.2 | is checking the person behind Carthas, to hire or work with them | asks about the role or the work, what they want to know and by when; points to About and the case studies | contact |
| UC-15.b | UC-15.2 | needs help with a Carthas app | asks which app, which device and what happened; points to that app’s support page if it has one | contact |
| UC-15.c | UC-15.2 | wants none of these | asks what they need and who should hear of it | contact |
| UC-15.d | UC-15.3 | asks for a price, a date or a promise | says that only the person behind Carthas can give one, and puts the question in the summary | contact |
| UC-15.e | UC-15.3 | asks for a person | record the request; offer a later reply only with contact details. Mention joining only when available, never give a join time | contact |
| UC-15.f | UC-15.2 | connection fails, a limit or refusal applies, or no guide answer arrives within 20 seconds total | on visitor connection loss try quietly for 10 visible seconds, then show the offline form in place with unsent words. Return automatically with those words only if the visitor neither edited the form nor deliberately entered a field; focus moved by the page does not count. On refusal show the form at once; at the guide deadline show it without another wait and do not return before an answer arrives | contact |
| UC-15.g | UC-15.1 | the chat cannot connect within 5 s | the form replaces the chat with the offline line and unsent words. Continue at UC-05 | contact |
| UC-15.h | UC-15.1 | scripts are off | the form stays without that line; UC-05 goes on from there | contact |
| UC-15.i | UC-15.3 | stops writing for 10 minutes, or closes the page | the summary is made from what was said and marks what is still unknown; a later message updates it | contact |
| UC-15.j | UC-15.2 | asks it for something else, or tries to change what it does | stays with the fixed questions. No request can make it generate a public answer | contact |
| UC-15.k | UC-15.2 | cancels: closes the page before the first Send | nothing is sent, nobody is notified and nothing is kept | leaves the site |
| UC-15.l | UC-15.3 | goes back to the page before | the conversation is kept; UC-16 goes on from there | home |
| UC-15.m | UC-15.4 | presses Delete this chat | replace the control and explanation with one question saying an existing summary stays. Focus Keep. Keep or Escape cancels. Delete removes messages, including synchronized copies, and prevents a later summary. After 10 seconds without confirmation show offline and retry deletion first on reconnect. Settle once per tab, preserving a deliberately entered or edited form and focus. Otherwise open empty on visitor confirmation; for expired receipts follow UC-16.c | contact |
| UC-15.n | UC-15.3 | the answerer deletes the conversation while it goes on | shows the form with the one line that the chat is offline; the next visit starts an empty chat | contact |

## Also answered
- No name, account or email address is needed before the first message.
- The guide asks fixed English questions. Each message shows who wrote it. AI writes only the private English summary.
- Only the optional reply step supplies an address or number. A contact by itself never confirms the recap.
- No error, code or cause is ever shown. There are two looks: the chat, or offline.
- Each message carries its own id, so pressing Send twice or reconnecting never shows it twice.
- Two pages open at once: both show the same conversation.
- The summary holds who it is, how to reach them, what they need, how they do it today, people and devices, timeline and budget if given, and what is still unknown.
- Notices, summaries and joining on the phone belong to the plan of the Carthas app.
