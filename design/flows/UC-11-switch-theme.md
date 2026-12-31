# UC-11 Switch between light and dark
Who: visitor
Starts when: the visitor finds the page too bright or too dark
Ends when: every page they open shows the theme they picked
Works offline: yes, on a page already open

## Main path
| Step | Person does | App does | Screen | State |
| --- | --- | --- | --- | --- |
| UC-11.1 | opens any page | shows it in the device’s theme, or in the one picked before | home | full |
| UC-11.2 | presses the moon or the sun | changes the page at once, keeps the pick in this browser and changes the picture on the button | home | full |
| UC-11.3 | opens another page | shows it in the picked theme from the first moment, with no flash of the other | work | full |

## Other paths
| Path | Leaves at | Because | What happens | Ends on |
| --- | --- | --- | --- | --- |
| UC-11.a | UC-11.2 | cancels: presses it again | returns to the theme before, and keeps that | home |
| UC-11.b | UC-11.2 | the browser refuses to store the pick, which fails without a message | the open page changes; the next page follows the device again | home |
| UC-11.c | UC-11.1 | scripts are off | the switch is hidden and every page follows the device | home |
| UC-11.d | UC-11.3 | goes back | reread the pick on pageshow and prerender activation, including Back to a cached page; reflect it in the pressed state | home |
| UC-11.e | UC-11.2 | has the site open in a second tab | that tab changes when its next page opens | home |

## Also answered
- Closed halfway: the pick is kept once the page has changed.
- Doing it twice fast: each press switches once, and the last one is kept.
- First time: the device’s theme. Hundredth: the pick, until the browser’s data is cleared.
- No connection: nothing is asked of the network.
