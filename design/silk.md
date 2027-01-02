# Silk current

Units below precede the 0.8 mark scale. See `tools/draw_hall.py`, `tools/screen_art.py`, `motion.csv` and the `home` states. The settled artwork is a reference, not a production animation.

Reserve 1040:300 on wide screens. Through 680 px, show the middle 952 drawing units in a 900:450 box. Through 440 px reserve 900:465 for controls. Clip beam ends only.

Read distance from the nonmoving wrapper. Start as soon as the whole picture fits. Hold the picture and links about 16% from the top for 62% of the viewport. Finish on release or page end. Round within one CSS pixel of either end. Reverse along the same path, using the glide and frame rates below.

Skip the hold on short screens, at large text sizes or if loading late would shift visible content. Use available travel, or the finished pose if none. Recheck after resize and history restoration.

Move the sheets up to 6.5 units vertically, the fragments 3 and the record 5.5. Tilt the sheets and record by less than one degree. Move these groups independently of the scroll transforms inside them.

Count only visible, unpaused time. One float takes 4.8 seconds. The silk repeats after four turns in 28.8 seconds. Tick zero is at 0 ms above and 61 ms below. Tick one is at 110 and 171 ms. No lower strike before its first tick.

Freeze that clock to look at a pose. Compare again 400 ms later at the same scroll position. The lightning changes shape and the papers float, but the fragments keep their place along the path. The check must not advance.

Strike. Each bolt starts 15 units off the C arm's end face, so the gap stays. The start slides along that face, up to 7 units towards the C's spine and 16 towards its tip. It lands 1.5 units inside the diamond's near edge, 42% to 92% of the way from the left corner. Three kinks sit near 20%, 49% and 78% of the line, on alternating sides, 3.75 to 7.5 units off it, each within 8% of its place along the line. Draw a filled blade with half-widths 0.3, 1.7, 2.5, 2.3 and 1.5 units from C to diamond, and a core at 42% of that width by night, 20% by day. Add one tapered fork on 85% of strikes. Strong strikes, 38% of them, are 25% wider, reach 9.5 units off the line and add a second fork. Halo strokes are 13 wide at 0.2 and 7 wide at 0.34. An eight-point spark of 9.5 units, 13 when strong, marks the landing point above the diamond. Each side ticks every 110 ms, the lower side 61 ms later. A tick starts a new strike with probability 0.45, forced after four quiet ticks. Shapes come from a hash of the tick number, so any clock time draws the same picture and item 12 stays exact. Opacity falls from 1 to 0.42 by night, 0.6 by day, over 400 ms. Day colours: blade #0B63D6, core #A9D6FF, halo #1E95FF. Remove the travelling highlight on the arcs. Recompute a shape only when its strike changes. The still shows the strike at clock zero.

Outlines. From 70% of the scroll, 5.4% later per sheet, each sheet fades in at its starting place at 30% opacity and 90% size instead of flying back. In states.csv, full-rest shows the finished record and faint sheet outlines. The still for reduced motion is unchanged.

Window edges. Above 1040 px, widen the silk canvas to the window and continue the silk leftward at full height. Continue the beam along its own line to the right window edge, outside the picture box where needed. It passes right of the text column and never crosses words. Keep the 1040:300 box for layout. Cap the canvas backing at 1.5 times and 2,560 px. Add 1920 px pictures to item 12.

Glide. Scrolling sets a goal. Each frame the shown progress moves towards it by the gap times 1 − e−dt/110 ms, at most one full run per 900 ms, and snaps within 0.5 ms of progress. Draw the papers at the display rate only while they move; the silk, bolts and beam stay at 30 per second. Pause freezes both. Resume snaps to the goal. Item 12 pictures wait for the glide to settle.

No Replay. Pause keeps its place at lower right. Only scrolling reaches full-rest.

Words follow. Let a be the record's own fade-in, smoothstep of (progress − 0.46) × 4.5. Mix the first line's colour from primary to secondary text by a, and the second line's the other way. Both lines are primary under reduced motion, while still and before the script is ready.

Charged beam. Each strike launches one pulse along the beam for 620 ms. Its head sits 18 + 1.3 × age units from the beam's start. Its length is 10 + 30 × (1 − age ÷ 620) units and its opacity 1 − age ÷ 620. Keep the previous strike's pulse alive beside the current one on each side. The pulses replace the beam's steady highlights. A flare at the diamond's centre uses the existing glow gradient, radius 30 + 22 × g and opacity 0.85 × g², where g is the brighter side's strike glow.

Finish glint. Between 83% and 99% of progress, move two slanted bands across the record, clipped to its outline. They are 20 and 5 units wide, lean 38 units over the record's 194-unit height and travel 300 units. Opacity is 0.3 × sin(π × q) for q from 0 to 1 over that range. It reverses with the scroll.

Opening pose. The inline drawing carries both poses and shows the finished one by default. The inline loader sits directly after the picture, so it runs before first paint. Its first statement marks the picture as opening unless the device asks for less motion. A blocked, failed or late file eases to the finished pose over 600 ms.

Initial page. The Astro build includes all words, links and an inline still SVG with matched font metrics. No preload. Count the compiled TypeScript loader within HTML.

One exception. Only / gets two outputs compiled from TypeScript. Cap the inline loader at 3 KB compressed and the integrity-pinned motion file at 16 KB. The latter contains all art and logic for Silk current. No other chunks, workers, libraries fetched separately, beacons, storage or external calls.

Eligibility. Require page load, a buffered first-contentful-paint observation, a visible active document, intersection with the hall and no reduced-motion preference. A speculative page cannot start it. With no signal, keep the still. Register each listener once. Recheck before drawing. Discard late results after 10 seconds from request.

Build checks. Extend the Python checks for build and search. Compare both TypeScript outputs byte for byte against an independently generated manifest for the approved Astro build. Require one Home template reference, a same-origin fixed path, MIME type, file hash and matching integrity attribute. Refuse unlisted assets, other executable tags, event attributes, changed bytes, imports and additional requests. Keep non-executable structured data separate.

Security. Add only the two hashes of the compiled TypeScript outputs to Home’s existing content policy. Do not enable arbitrary same-origin code, inline scripts or dynamic evaluation. Match the exact theme switch bytes compiled separately from TypeScript, at 1 KB or less. Only Cloudflare adds the approved beacon, never the Astro build. Test that Work and Contact cannot use the Home exception. Contact’s chat remains separate.

Size. Keep 13.5 KB built HTML, 14 KB served, no early request but the font and the prerender rules, and 100 KB including all assets by default. With the Home exception, require both Home minus that exact file ≤100 KB and Home including it ≤116 KB. Count the loader in both. Other pages keep 100 KB. Check both preview and served totals including any counter.

Release. Keep three mobile Lighthouse runs, median main content ≤1 s, blocking ≤50 ms, performance ≥98 and search 100. Use worst layout shift ≤0.01. Run with the piece active, not just the still. Retain the monthly visitor targets. A miss blocks the change; first optimize the piece, never hide the words or relax a check. If still over, bring the tradeoff back to you.
