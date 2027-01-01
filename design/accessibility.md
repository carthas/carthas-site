# Accessibility

What the site owes people who listen to the screen, use a keyboard, enlarge the words, need strong contrast or cannot stand flashes.
`accessibility.csv` holds the spoken part, one row for each thing on a page. The words themselves are in the copy deck.

## Contents

1. Targets
2. Colors and contrast
3. Press areas and the focus mark
4. Large words, zoom and wide spacing
5. Movement and flashes
6. What Contact says, and where the focus goes
7. The form alone
8. Fields that are missing or wrong
9. Keyboard
10. Contrast themes, bold words, spoken commands and captions
11. What browsers leave to the site
12. Page by page
13. How each target is checked
14. Known gaps

## 1. Targets

The site must meet WCAG 2.2 at level AA, and more where the third column says so. All links were read on 2026-12-29.
The site makes no public claim about meeting it.

| Target | Value on this site | Beyond level AA | Source |
| --- | --- | --- | --- |
| Contrast of words | 4.5 to 1 at every size | large words may have 3 to 1; here they do not | [WCAG 2.2, 1.4.3](https://www.w3.org/TR/WCAG22/#contrast-minimum) |
| Contrast of outlines, signs and focus marks | 3 to 1 | | [WCAG 2.2, 1.4.11](https://www.w3.org/TR/WCAG22/#non-text-contrast) |
| Press area | 44 by 44 pixels, never overlapping. A mail link inside a sentence has 44 in height | level AA asks 24 | [WCAG 2.2, 2.5.8 and 2.5.5](https://www.w3.org/TR/WCAG22/#target-size-minimum) |
| Zoom | 200%, and a window 320 pixels wide, which equals 1280 at 400%. Nothing scrolls sideways | | [WCAG 2.2, 1.4.4 and 1.4.10](https://www.w3.org/TR/WCAG22/#reflow) |
| Wide spacing | Lines 1.5, letters 0.12, words 0.16 and paragraphs 2 times the type size cut nothing off | | [WCAG 2.2, 1.4.12](https://www.w3.org/TR/WCAG22/#text-spacing) |
| Color | Never the only sign. A wrong field has words and a thicker outline | | [WCAG 2.2, 1.4.1](https://www.w3.org/TR/WCAG22/#use-of-color) |
| Movement | Every row of `motion.csv` has a reduced form, and the picture on Home has a pause button | level AA asks only for the button | [WCAG 2.2, 2.2.2 and 2.3.3](https://www.w3.org/TR/WCAG22/#pause-stop-hide) |
| Flashes | Places that flash more than 3 times a second cover at most 10,912 square pixels in any 341 by 256 window | the limit is 21,824 | [WCAG 2.2, 2.3.1](https://www.w3.org/WAI/WCAG22/Understanding/three-flashes-or-below-threshold.html) |
| Time | Nothing that needs an answer goes away by itself. Lines for screen readers alone stay 10 seconds | | [WCAG 2.2, 2.2.1](https://www.w3.org/TR/WCAG22/#timing-adjustable) |
| Spoken label | Starts with the words on the control | level AA asks that it holds them | [WCAG 2.2, 2.5.3](https://www.w3.org/TR/WCAG22/#label-in-name) |
| News on the page | Said once, politely, without moving the focus, unless the thing in focus goes away | | [WCAG 2.2, 4.1.3](https://www.w3.org/TR/WCAG22/#status-messages), [ARIA23](https://www.w3.org/WAI/WCAG22/Techniques/aria/ARIA23) |

WCAG 2.2 is dated 12 December 2024. The roles follow [WAI-ARIA 1.2](https://www.w3.org/TR/wai-aria-1.2/). Nothing depends on ARIA 1.3 or on `ariaNotify`, because browsers do not agree on it yet.

## 2. Colors and contrast

Use `tokens/contrast.csv` and both theme files. The generator resolves aliases; `tools/check` measures each listed ratio and checks the observed component pairs. Divider ink may only divide. Controls use `color.line.control`. Wrong fields use a two-pixel main-text outline. Both Home statements use the main text color when still or waiting; only during motion do they alternate with secondary text.

## 3. Press areas and the focus mark

- Every control is at least 44 by 44. In the approved trial the four menu links were 41 to 42.5 high and as little as 33.5 wide. Padding fixes that.
- The focus mark is an outline of 2 pixels in the accent color, 2 pixels away from the control. It shows for the keyboard, not for a pointer.
- Nothing cuts the mark off. The focus mark belongs to the frame around messages. Do not fade their upper edge.
- A link inside a sentence is underlined at rest, such as the mail link on Contact. The bar links and the two service statements on Home are not underlined at rest. Underline the statements on hover; give keyboard focus its own mark.

## 4. Large words, zoom and wide spacing

- Type sizes are in `rem`, so the browser's own text size works as well as its zoom.
- No box that holds words has a fixed height. The chat keeps its approved height, and the messages scroll inside it.
- At 320 by 256 pixels the messages still have 110 pixels of height in the trial. The page itself scrolls.
- The menu wraps to a second line when wide spacing needs it. Without that rule it ran past the edge at 320 pixels in the trial.

## 5. Movement and flashes

With less motion asked for, Home shows the still drawing, no pause button and both lines in the main color. Dots rest, and looks change at once.

Use the stricter limit in `acceptance.md`: at most 10,912 square pixels flashing more than three times per second in **every** 341 by 256 window. Silk threads must be narrower than 3.4 CSS pixels. Check both themes, general and saturated red transitions, raw counts and the allowed fine-pattern treatment. Changed timing, strokes, colors or flare require a new measurement. The static drawings do not establish this result. See `tools/measure_flash.py` for the isolated frame counter.

## 6. What Contact says, and where the focus goes

One line speaks for the whole page: `contact.spoken`. Nobody sees it.
It stands outside the chat and the form, because a line inside a look that goes away can go away before it is said.
Each event is told once: by the spoken line, or by a move of the focus.
When chat reopens, two events need both because the message box alone does not say what happened: the chat's return and a confirmed visitor deletion. There the line follows 0.7 seconds after the focus.
The focus moves only when the thing that has it goes away, or when the person pressed something that leads elsewhere.

| What happens | What is said | When | Where the focus goes |
| --- | --- | --- | --- |
| The page opens and connects | nothing | | stays |
| A visitor comes back to a chat with messages | Your earlier messages are here. | once, when they show | stays |
| They send a message | Your message is in the chat. | at once, also while connecting | stays in the message box |
| The Carthas guide writes | The Carthas guide is writing. | after 5 seconds, and once more after 15 | stays |
| The answer arrives | `contact.spoken.answer` with the actual author and whole checked answer | once | stays |
| The connection is lost for under 10 seconds | nothing | | stays |
| The chat goes offline, focus in the message box or on its Send | the field's label, their words, then the offline line | with the focus | the form's message field, which holds their words |
| The same, focus on anything else in the chat | the offline line | with the focus | the offline line |
| The same, focus elsewhere on the page or nowhere | the offline line | at once | stays |
| The chat returns, focus where the page had put it | The chat is back. | 0.7 seconds after the focus | the message box, which holds their words |
| The chat returns, focus elsewhere on the page or nowhere | The chat is back. | at once | stays |
| An answer was missed while offline | `contact.spoken.answer` with the original author and whole answer | after The chat is back. | stays |
| They press Delete this chat | the question, with what stays, then Keep | with the focus | Keep |
| They press Keep or Escape | the button's label, and what deleting does | with the focus | Delete this chat |
| They press Delete | nothing until the service confirms | | stays on Delete, which rests |
| Visitor deletion is confirmed and the empty chat opens | Your messages are deleted. | 0.7 seconds after moving focus; immediately if it stays | the message box if the focused element disappears; otherwise stays |
| A late result from any tab reaches a tab with deliberate form entry or editing | no deletion or chat-back line, including on a duplicate | apply the result once without replacing the form or draft | stays in that tab |
| An expired receipt is reconciled without knowing who deleted | nothing about a prior chat or deletion | fresh visit only, after verification | no focus move for the result |
| The owner deletes an active chat | the offline line, never the visitor deletion line | once, by focus or `contact.spoken` | follow `contact.screen` → `chat-deleted` in `interactions.csv` |
| The service does not confirm in 10 seconds | the offline line | with the focus | the offline line |
| From 3,800 characters | how many are left, or too many | 1 second after typing rests | stays |
| Send on the form fails | the line that sending is offline | once for each failed Send | stays on Send |
| Later, not at launch: someone joins or leaves | only `contact.joined.joined` or `contact.joined.left`; cancel dots, pending guide writing announcements and the guide deadline on Join. No waiting reminders, even after phone loss | once per confirmed transition | stays |

More rules:

- **Reading order**: `contact.agent-note` comes before the messages and the message box, also while connecting. It is the box's description too, so a person who jumps to the box still hears it.
- **Never half an answer.** The chat gets each answer whole. Dots are a picture that says nothing, with one sentence for people who come across them.
- **No repeats.** A message that was already shown is not said again after a lost connection.
- **Out of sight.** While the tab is hidden, lines wait. They are said when the visitor comes back to it.
- **Dimmed, never disabled.** Buttons that wait use `aria-disabled`. The real `disabled` would drop the focus.
- **The messages** are a non-live list named Messages in the scroll frame. Use `message.by` for `{who}` even after reconnect or Leave: Carthas guide for `ai-agent`, the person’s public name for `answerer`. Do not echo the visitor. Only `contact.spoken` is a live log. Each starts with who wrote it, as a heading, so a person can jump from message to message. The visitor's own start with You, which only a screen reader meets.

## 7. The form alone

Visitors meet the form when the chat is off, at its monthly limit, unavailable or not yet launched, or when scripts are off.

- The offline line comes first, then the prompts, the fields, Send, the reply promise and the mail address.
- Before the chat has launched, and with scripts off, the offline line is left out. Then nothing is said when the page opens.
- The message field is described by the offline line and the prompts, so a person whose focus lands there hears why.
- When the chat's file does not load, nothing can speak or move the focus. The form is then the next thing in reading order.
- **Send fails with scripts on**: every word stays, `contact.send-problem` shows and is said once, and the focus stays on Send. The button keeps its label Send.
- **Send fails with scripts off**: Message not sent opens. The focus starts on the field to fix, or on the line that sending is offline. The page does this with `autofocus`, so it needs no script.

## 8. Fields that are missing or wrong

This is separate from a Send that fails.

- Send checks all three fields. Each one that is empty or wrong gets a line beside its label, and the focus goes to the first.
- That field reads: label, words typed, invalid, then its line.
- The lines are Write your name., Write an email address with an @., Write a message., and Shorten your message by 12 characters.
- The last one is needed because messages that move over from the chat can pass 4,000 characters together. Without it, the service would refuse them and the page would wrongly say that sending is offline.
- The browser's own bubbles do not show while scripts run. They leave by themselves and look different in every browser. GOV.UK [turns them off](https://design-system.service.gov.uk/patterns/validation/) too. With scripts off they work as before.
- A line goes when a later Send finds its field right.

## 9. Keyboard

- Tab follows the reading order of `elements.csv`. No page traps the focus and none has shortcuts of its own.
- The first Tab shows Skip to content, which leads to the page's heading.
- Enter sends in the chat on a computer, and Shift with Enter adds a line. Send is always there for people who cannot use Enter.
- The messages take the focus, and the arrow keys scroll them.
- Escape does one thing on the whole site: it closes the delete question.
- The pause button on Home keeps the focus when pressed. If it goes away while it has the focus, the picture takes it.

## 10. Contrast themes, bold words, spoken commands and captions

- **Windows contrast themes** replace the site's colors. The logo, the moon, the sun and the pause sign must then take the theme's own colors. In the approved trial the logo was nearly invisible on a white theme. The visitor's messages get an outline, since their ground goes away, and the dots take the text color. The picture on Home keeps its own colors on its own ground.
- **More contrast**, as a setting of the device: no second set of colors. Check all word pairs against the token table.
- **Bold words** is a phone setting for apps. Browsers do not pass it on to a website, so there is nothing to do.
- **Spoken commands** work because each spoken label starts with the words on the control.
- **Captions**: the site has no sound and no video.

## 11. What browsers leave to the site

| What happens | What the site does | Known from |
| --- | --- | --- |
| Safari gives a clicked button no focus, so the page cannot tell where the person is | Delete and the form's Send take the focus themselves when pressed | Measured in Safari's engine |
| Safari stops calling a list a list when its bullets are removed | The list gets `role="list"` | Read |
| A line that speaks can stay silent when its box goes away at the same moment | One line outside both looks | Read; a real reader must prove it |
| A picture drawn with its own colors ignores a contrast theme | The signs take the theme's colors | Measured in Chrome |
| A focus mark is cut by a fade on the same box | The frame around the messages carries it | Measured in Chrome |

## 12. Page by page

On every page the focus starts at the top, and a screen reader says the page's title first. The title is the page's name, then Carthas.
On every page the words wrap, the page grows downward, and nothing scrolls sideways at 320 pixels or 200%.

| Page | Where the focus lands | What wraps, stacks or scrolls at the largest size |
| --- | --- | --- |
| home | at the top. When the pause button goes away with the focus, on the picture | The headline wraps to three lines. The picture keeps its shape. The pause button stays 44 by 44 |
| work | at the top | Each project's name, problem and number stack |
| case-study | at the top | The numbers stack. The drawing changes to its tall form and is never cut |
| project-preview | at the top | The planned list wraps |
| services | at the top. From a statement on Home, reading starts at that statement's heading | The three steps stack |
| about | at the top | The photo stands above the name |
| contact | at the top; then as section 6 says | The messages scroll in their frame. The delete lines stand above their buttons. Send stays beside the message box |
| contact-sent | at the top; the heading says that the message arrived | The two links stack |
| contact-failed | on the field to fix, or on the line that sending is offline | Each problem line goes under its label when it does not fit beside it |
| privacy | at the top | The statement wraps |
| not-found | at the top; the heading says that the page does not exist | The three links stack |
| apps | at the top | Each app's name, purpose and links stack |
| app-privacy | at the top | The text wraps |
| app-support | at the top | Questions and answers wrap |

No page opens a dialog. The delete question stands in the page, so it traps nothing.

## 13. How each target is checked

| What | By what | When |
| --- | --- | --- |
| Spoken rows and contrast | `tools/check` and its broken samples | every change |
| What Contact says and where the focus goes, all rows of section 6 | a test in Chrome, Firefox and Safari's engine, as in the trial | every change to Contact |
| Labels, roles, levels, contrast on every page, by night and by day | axe-core inside the page tests | every change |
| 320 by 256 pixels, 200% and wide spacing | page tests that look for sideways scrolling, cut words and overlaps | every change |
| Press areas | page tests that measure every control | every change |
| Flashes | `tools/measure_flash.py` on the built picture | when the picture changes, and before opening |
| A contrast theme | a picture of each page with forced colors | when the look changes |
| NVDA with Chrome on Windows | a program that reads what NVDA says, on a hosted Windows machine | before opening, and when Contact changes |
| VoiceOver with Safari on a Mac | the same on a hosted Mac, never on a person's own | before opening |
| VoiceOver with Safari in an iPhone simulator, for the reading order and the words | [Apple's test interface for VoiceOver](https://developer.apple.com/documentation/xcuiautomation/xcuivoiceoverservice), new in iOS 27, on a hosted Mac. The test is written in Swift | before opening, and when Contact changes |
| TalkBack with Chrome on Android | an emulator | before opening |
| VoiceOver on an iPhone, for lines said by themselves and for a focus the page moves | the owner; one unlisted link and all instructions together, as in `acceptance.md` | before opening |

Readers were chosen by the [WebAIM survey of July and August 2026](https://webaim.org/projects/screenreadersurvey11/) with 1,780 answers. On phones 72.2% use VoiceOver. On computers 69.2% often use JAWS and 59.3% NVDA.

## 14. Known gaps

- **No real screen reader has read these pages yet.** The trial proves what reaches a reader, not what each one says.
- **JAWS** is the most used reader on computers and needs a paid license. NVDA stands for it on Windows.
- Whether an iPhone follows the focus into the form when the chat goes offline is not known. Only a real iPhone shows it. In [published runs](https://github.com/marybm-dev/vofocus/blob/main/docs/VOICEOVER-AUTOMATION.md) the simulator moved the focus unreliably and missed an announcement that a phone cut off.
- Apple's test interface for VoiceOver was read about, not tried with a web page.
- Firefox and Safari's engine were run on a Mac. Edge was not run; it has the same engine as Chrome.
- The event trial covered Contact only. Static page drawings are not speech results.
