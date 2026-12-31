# UC-12 Stop the moving picture
Who: visitor
Starts when: the movement on Home disturbs the visitor
Ends when: Silk current stands still
Works offline: yes, on a page already open

## Main path
| Step | Person does | App does | Screen | State |
| --- | --- | --- | --- | --- |
| UC-12.1 | opens Home | moves the silk, lightning and beam; papers and the two statements follow scroll progress | home | full |
| UC-12.2 | presses pause in the corner of the hall | stops it where it is and shows that it is paused | home | full |

## Other paths
| Path | Leaves at | Because | What happens | Ends on |
| --- | --- | --- | --- | --- |
| UC-12.a | UC-12.2 | cancels: presses it again | floating continues from the held time and the papers snap to the current scroll position | home |
| UC-12.b | UC-12.1 | the device asks for less motion | nothing moves and the control is hidden | home |
| UC-12.c | UC-12.2 | goes on and comes back | a cached document keeps its pause. A new document has no saved pause and checks motion eligibility again | home |
| UC-12.d | UC-12.1 | the browser is too old, or the motion file is blocked, late or fails | settle on the finished still with no Pause. All links remain usable | home |
| UC-12.e | UC-12.2 | uses the browser’s back button | leave Home without writing pause to storage | leaves the site |

## Also answered
- The motion requests one late file after the words show. Pausing needs no network or storage.
- Closed halfway: it moves again on the next visit, unless the device asks for less motion.
- Doing it twice fast: each press switches once.
- First time and hundredth: the same. This path stores no visitor identity.
