"""Draws the still picture of Home, "Silk current", from its approved formulas. Standard library only.

  python3 design/tools/draw_hall.py     writes assets/pictures/hall-silk-still.svg

It shows clock zero of the moving picture: every second of the 72 threads of silk, the upper strike with the flare and the
first pulse, solid sheets and the finished record. The script on Home starts from the same formulas, so nothing jumps.
Colors are tokens. The classes record and tick let the page show
the opening pose while the script is on its way. Coordinates belong to the drawing: 1040 by 300, and the mark's own units inside it at 0.8.
"""

import math
from tokens import load
from pathlib import Path

ASSETS = Path(__file__).resolve().parent.parent / "assets"
LEFT = -452  # the silk reaches the left edge of a window 1920 pixels wide
EVERY, STRONGER = 2, 1.45
PHASE = 4.35
BASE, _ = load()


def duration(name):
    return BASE["motion.hall." + name]["final"]["value"]


def tick_at(side, number):
    return number * duration("feeds-tick") + side * duration("feeds-side")


def first_strike(side, clock):
    # The lower branch has no preceding strike or pulse before its first tick.
    age = clock - tick_at(side, 0)
    if age < 0:
        return None
    return strike(side, 0, age)


def color(role):
    return f"var(--color-{role})"


def short(value, digits=2):
    text = f"{value:.{digits}f}"
    text = text.rstrip("0").rstrip(".") if "." in text else text
    return "0" if text in ("-0", "") else text


def silk_height(u, x, phase=PHASE):
    """Height of the thread u (0 to 1) at x, from the approved formula."""
    w = x / 100
    z = min(1, max(0, 1 - x / 403))
    taper = min(1, (604 - x) / 122)
    reach = (8.2 + z**1.45 * (96 + 12 * math.sin(phase))) * taper
    broad = math.sin(1.93 * w + u * 3.65 - phase) + 0.22 * math.cos(3.1 * w - u * 5.4 - phase * 0.75)
    inside = math.sin(w * 2.6 + u * 2.8 - phase) + 0.52 * (u - 0.5)
    blend = min(z * 3, 1)
    return 142.8 + reach * (broad * blend + inside * (1 - blend))


def silk_thread(u, step=48):
    """One thread as smooth curves, each 48 units long, in whole units.

    Home's file has a size limit, so every curve after the first is an s: it mirrors the last control point
    instead of writing its own, which rounding moves by a unit at most.
    """
    points = [LEFT + step * i for i in range((604 - LEFT) // step + 1)]
    slope = {x: (silk_height(u, x + 0.5) - silk_height(u, x - 0.5)) for x in points}
    slope[points[-1]] = silk_height(u, points[-1]) - silk_height(u, points[-1] - 1)
    y = {x: round(silk_height(u, x)) for x in points}
    third = step // 3
    start = points[0]
    path = f"M{start} {y[start]}c{third} {round(silk_height(u, start) + slope[start] * third) - y[start]} "
    parts = []
    for x in points[:-1]:
        after = x + step
        two = round(silk_height(u, after) - slope[after] * third) - y[x]
        parts.append(f"{2 * third} {two} {step} {y[after] - y[x]}")
    return (path + "s".join([parts[0], " ".join(parts[1:])])).replace(" -", "-")


def silk():
    """Every second of the 72 moving threads, in the same place and a little stronger, so the script can take over unseen."""
    plain, bright = "", ""
    for i in range(0, 72, EVERY):
        u = i / 71
        if i % 8 == 0:
            bright += f'<path d="{silk_thread(u)}"/>'
        else:
            strength = 0.16 + 0.45 * (0.5 + 0.5 * math.cos(11 * u - PHASE * 1.25))
            plain += f'<path opacity="{short(min(1, strength * STRONGER))}" d="{silk_thread(u)}"/>'
    return (
        f'<g fill="none" stroke-width="1.2"><g stroke="{color("hall-silk")}">{plain}</g>'
        f'<g stroke="{color("hall-silk-shine")}" stroke-width="1.4" opacity=".64">{bright}</g></g>'
    )


def chance(n):
    """A fixed pseudo-random number from 0 to 1 for n, in 32-bit arithmetic as the script computes it."""

    def signed(value):
        value &= 0xFFFFFFFF
        return value - 0x100000000 if value & 0x80000000 else value

    h = signed(n * 374761393 + 668265263)
    h = signed(signed(h ^ ((h & 0xFFFFFFFF) >> 13)) * 1274126177)
    h = signed(h ^ ((h & 0xFFFFFFFF) >> 16))
    return (h & 65535) / 65535


def strike(side, number, age):
    """Paths of one strike at its elapsed age: its line, its blade and forks, two cores and its spark."""
    way = 1 if side else -1
    seed = number * 31 + side * 977
    big = chance(seed + 1) > 0.62
    along = (chance(seed + 2) - 0.3) * 16
    at = 0.42 + 0.5 * chance(seed + 3)
    start = (590.4 + along, 226 + way * (49.4 + along))
    end = (594.5 + 32 * at, 226 + way * (32 * at - 1.5))
    length = math.dist(start, end)
    ux, uy = (end[0] - start[0]) / length, (end[1] - start[1]) / length
    turn = 1 if chance(seed + 4) > 0.5 else -1
    points = [start]
    for i in range(3):
        t = 0.2 + 0.29 * i + (chance(seed + 5 + i) - 0.5) * 0.16
        off = turn * (0.5 + 0.5 * chance(seed + 10 + i)) * (9.5 if big else 7.5)
        points.append(
            (start[0] + (end[0] - start[0]) * t - uy * off, start[1] + (end[1] - start[1]) * t + ux * off)
        )
        turn = -turn
    points.append(end)

    def xy(x, y):
        return f"{short(x)} {short(y)}"

    def blade(scale):
        out, home = "", ""
        for i, (x, y) in enumerate(points):
            before, after = points[max(0, i - 1)], points[min(4, i + 1)]
            size = math.dist(before, after)
            width = scale * (1.25 if big else 1) * (0.3, 1.7, 2.5, 2.3, 1.5)[i]
            ox, oy = -(after[1] - before[1]) / size * width, (after[0] - before[0]) / size * width
            out += ("M" if i == 0 else "L") + xy(x + ox, y + oy)
            home = "L" + xy(x - ox, y - oy) + home
        return out + home + "Z"

    forks = ""
    for j in range(2 if big else 1):
        if j == 1 or chance(seed + 20) > 0.15:
            start_at = (1 if chance(seed + 21) > 0.5 else 2) if j == 0 else 3
            (x, y), (px, py) = points[start_at], points[start_at - 1]
            lean = (-1 if (y - py) * ux - (x - px) * uy > 0 else 1) * (0.5 + 0.45 * chance(seed + 22 + j))
            ax, ay = ux * math.cos(lean) - uy * math.sin(lean), ux * math.sin(lean) + uy * math.cos(lean)
            one = 7 + 6 * chance(seed + 24 + j)
            more = lean + (chance(seed + 26 + j) - 0.5) * 1.3
            two = 5 + 6 * chance(seed + 28 + j)
            mx, my = x + ax * one, y + ay * one
            ex, ey = (
                mx + (ux * math.cos(more) - uy * math.sin(more)) * two,
                my + (ux * math.sin(more) + uy * math.cos(more)) * two,
            )
            forks += (
                "M"
                + xy(x - ay * 1.3, y + ax * 1.3)
                + "L"
                + xy(mx - ay * 0.8, my + ax * 0.8)
                + "L"
                + xy(ex, ey)
                + "L"
                + xy(mx + ay * 0.8, my - ax * 0.8)
                + "L"
                + xy(x + ay * 1.3, y - ax * 1.3)
                + "Z"
            )
    line = "M" + "L".join(xy(x, y) for x, y in points)
    glow = max(0, 1 - age / duration("feeds"))
    first, reach = chance(seed + 40) * 1.57, (13 if big else 9.5) * (0.4 + 0.6 * glow)
    spark = ""
    for i in range(8):
        radius = reach * (1 if i % 4 == 0 else 0.55) if i % 2 == 0 else 1.3
        angle = first + i * math.pi / 4
        spark += ("M" if i == 0 else "L") + xy(
            end[0] + math.cos(angle) * radius, end[1] + math.sin(angle) * radius
        )
    return {
        "line": line,
        "blade": blade(1) + forks,
        "core_day": blade(0.2),
        "core_night": blade(0.42),
        "spark": spark + "Z",
        "glow": glow,
        "age": age,
    }


def lightning(clock):
    """Returns what lies under the diamond, then what lies over it."""
    strikes = [s for side in (0, 1) if (s := first_strike(side, clock))]
    g = max(s["glow"] for s in strikes)
    under = ""
    over = f'<circle cx="625" cy="226" r="{short(30+22*g)}" fill="url(#hall-charge)" opacity="{short(.85*g*g)}"/>'
    for s in strikes:
        under += (
            f'<g opacity="{short(.5 + .5 * s["glow"])}"><g fill="none" stroke="{color("hall-strike-halo")}"><path stroke-width="13" opacity=".2" d="{s["line"]}"/>'
            f'<path stroke-width="7" opacity=".34" d="{s["line"]}"/></g>'
            f'<path fill="{color("hall-strike-blade")}" stroke="{color("hall-strike-blade")}" stroke-width=".6" d="{s["blade"]}"/>'
            f'<path fill="{color("hall-strike-core")}" d="{s["core_day"]}"/><path fill="{color("hall-strike-core-wide")}" d="{s["core_night"]}"/></g>'
        )
        over += (
            f'<path fill="{color("hall-strike-core")}" stroke="{color("hall-strike-blade")}" stroke-width=".5" '
            f'opacity="{short(.35 + .65 * s["glow"])}" d="{s["spark"]}"/>'
        )
    return under, over, "".join(pulse(s["age"]) for s in strikes)


def pulse(age):
    """The highlight that a strike sends down the beam, this many milliseconds after it."""
    if not 0 <= age < duration("pulse"):
        return ""
    strength = 1 - age / duration("pulse")
    head, length = 18 + 1.3 * age, 10 + 30 * strength
    ends = [f"{short(653 + .9656 * at)} {short(226 - .26 * at)}" for at in (max(0, head - length), head)]
    return f'<path opacity="{short(strength)}" d="M{"L".join(ends)}"/>'


def stops(role, rows):
    return "".join(
        f'<stop{f" offset={chr(34)}{o}{chr(34)}" if o else ""} stop-color="{color(role)}"{f" stop-opacity={chr(34)}{a}{chr(34)}" if a != 1 else ""}/>'
        for o, a in rows
    )


HALO = [
    (0, 0),
    (0.11, 0.02),
    (0.22, 0.075),
    (0.32, 0.19),
    (0.4, 0.38),
    (0.46, 0.62),
    (0.5, 0.9),
    (0.54, 0.62),
    (0.6, 0.38),
    (0.68, 0.19),
    (0.78, 0.075),
    (0.89, 0.02),
    (1, 0),
]
HALO_END = [(0, 0.9), (0.08, 0.62), (0.2, 0.38), (0.36, 0.19), (0.56, 0.075), (0.78, 0.02), (1, 0)]


def picture():
    c, pink, accent = color, color("drawing-pink"), color("accent-rest")
    under, over, pulses = lightning(0)
    # The mark is scaled to 80%. Extend its ray past the widest window, halo included.
    long_beam = "M653 226l2094 -564"
    defs = (
        f'<radialGradient id="hall-glow">{stops("hall-glow-center", [(0, 1)])}{stops("hall-glow", [(.45, .3), (1, 0)])}</radialGradient>'
        f'<linearGradient id="hall-wall">{stops("hall-wall", [(0, 0), (.38, 1), (.62, 1), (1, 0)])}</linearGradient>'
        '<linearGradient id="hall-fade" x2="0" y2="1"><stop stop-color="#fff" stop-opacity="0"/><stop offset=".3" stop-color="#fff"/>'
        '<stop offset=".7" stop-color="#fff"/><stop offset="1" stop-color="#fff" stop-opacity="0"/></linearGradient>'
        '<mask id="hall-mask" maskUnits="userSpaceOnUse" x="0" y="48" width="1040" height="372"><path fill="url(#hall-fade)" d="M0 48H1040V420H0Z"/></mask>'
        f'<linearGradient id="hall-halo" gradientUnits="userSpaceOnUse" x1="639" y1="173.9" x2="667" y2="278.1">{stops("hall-beam-halo", HALO)}</linearGradient>'
        f'<radialGradient id="hall-halo-end" gradientUnits="userSpaceOnUse" cx="653" cy="226" r="54">{stops("hall-beam-halo", HALO_END)}</radialGradient>'
        f'<linearGradient id="hall-throat">{stops("hall-throat", [(0, 1), (.55, 1), (1, 0)])}</linearGradient>'
        f'<radialGradient id="hall-charge">{stops("hall-charge", [(0, .95), (.35, .5), (1, 0)])}</radialGradient>'
        f'<linearGradient id="hall-leaf" x2=".75" y2="1">{stops("background-surface", [(0, 1), (.56, 1)])}{stops("hall-wall", [(1, 1)])}</linearGradient>'
        f'<linearGradient id="hall-edge" x2=".2" y2="1">{stops("text-primary", [(0, 1)])}{stops("drawing-pink", [(.36, 1), (1, .32)])}</linearGradient>'
        f'<linearGradient id="hall-ice" x2=".86" y2=".9">{stops("accent-rest", [(0, 1), (.3, .2)])}{stops("hall-beam", [(.66, .07)])}{stops("accent-rest", [(1, .45)])}</linearGradient>'
        f'<path id="hall-beam" d="{long_beam}"/>'
        f'<g id="hall-sheet"><path d="M-65-88H35L65-58V88H-65Z" fill="url(#hall-leaf)" stroke="url(#hall-edge)" stroke-width="2.5"/>'
        f'<path d="M35-88V-58H65" stroke-width="2" fill="{pink}" fill-opacity=".26"/><path d="M-48-67H-10" stroke-width="6"/></g>'
        '<path id="hall-record" d="M-77-97H77V97H-77Z"/>'
    )
    mark = (
        '<path fill="url(#hall-wall)" mask="url(#hall-mask)" d="M0-65L398 185V355L0 660ZM1040-65L642 185V355L1040 660Z"/>'
        '<ellipse cx="520" cy="234" rx="340" ry="186" fill="url(#hall-glow)"/>'
        '<path fill="url(#hall-throat)" d="M448 226L520 154L556 190V262L520 298Z"/>'
        f'<path fill="{c("hall-upper-left")}" d="M520 65L359 226L448 226L520 154Z"/><path fill="{c("hall-lower-left")}" d="M359 226L520 387L520 298L448 226Z"/>'
        f'<path fill="{c("hall-upper-right")}" d="M520 65L600 146L556 190L520 154Z"/><path fill="{c("hall-lower-right")}" d="M520 387L600 306L556 262L520 298Z"/>'
        f'<g fill="none" stroke-width="2.5"><path stroke="{pink}" d="M520 387L359 226L520 65"/>'
        f'<path stroke="{accent}" d="M520 65L600 146L556 190L520 154L448 226L520 298L556 262L600 306L520 387"/></g>'
    )
    light = (
        '<circle cx="625" cy="226" r="100" fill="url(#hall-charge)"/>'
        '<use href="#hall-beam" stroke="url(#hall-halo)" stroke-width="108"/><path fill="url(#hall-halo-end)" d="M667 278.1A54 54 0 0 1 639 173.9Z"/>'
        + under
        + f'<g stroke-linecap="round"><use href="#hall-beam" stroke="{c("hall-beam-glow")}" stroke-width="22" opacity=".16"/>'
        f'<use href="#hall-beam" stroke="{c("hall-beam")}" stroke-width="8"/><use href="#hall-beam" stroke="{c("hall-beam-core")}" stroke-width="2.5"/>'
        f'<g stroke="{c("hall-core")}" stroke-width="4.5">{pulses}</g></g>'
        f'<path fill="{accent}" d="M625 194L657 226L625 258L593 226Z"/>'
        f'<path fill="none" stroke="{c("hall-core")}" stroke-width="1.6" d="M625 198L653 226L625 254L597 226ZM625 198V212M653 226H639M625 254V240M597 226H611"/>'
        f'<path fill="{c("hall-core")}" d="M625 212L639 226L625 240L611 226Z"/>' + over
    )
    sheets = (
        f'<g transform="translate(86 31.5) scale(.78)" fill="none" stroke="{pink}" stroke-width="2.8">'
        '<g transform="translate(184 134) rotate(-23)"><use href="#hall-sheet"/><path d="M-49-40H49V61H-49ZM-49-18H49M-49 3H49M-49 24H49M-49 45H49M-18-40V61M23-40V61" opacity=".74"/>'
        f'<path d="M-49-40H49V-18H-49Z" fill="{pink}" opacity=".36"/></g>'
        '<g transform="translate(236 139) rotate(-6)"><use href="#hall-sheet"/><path d="M-47-39H47M-47-18H22M-47 3H40M-47 24H36M-47 45H8" opacity=".77"/></g>'
        f'<g transform="translate(289 153) rotate(12)"><use href="#hall-sheet"/><path d="M-46-38H46V14H-9L-30 31V14H-46Z" fill="{pink}" fill-opacity=".08"/>'
        '<path d="M-26-12H-25M-1-12H0M24-12H25" stroke-linecap="round" stroke-width="9"/><path d="M-45 52H46M-45 66H19" opacity=".65"/></g></g>'
    )
    record = (
        f'<g transform="translate(826 142) skewY(-10)" stroke="{accent}" stroke-width="2.5" fill="{c("background-surface")}"><g class="record">'
        '<use href="#hall-record" x="7" y="5" opacity=".72"/><use href="#hall-record"/><use href="#hall-record" fill="url(#hall-ice)"/>'
        f'<path d="M-71-90H-10L-71 27ZM9-90H19L-70 67V48Z" fill="{c("hall-core")}" opacity=".1" stroke="none"/>'
        '<path d="M-70-89H69V89H-70Z" fill="none" stroke-width="1" opacity=".6"/>'
        f'<circle cy="-32" r="36" fill="{accent}" stroke-width="11" stroke-opacity=".16"/>'
        f'<path class="tick" d="M-18-33L-4-19L20-46" stroke="{c("text-on-accent")}" stroke-width="8" stroke-linejoin="round" stroke-linecap="round" fill="none"/>'
        '<g stroke-width="5"><path d="M-44 29H-34M-44 46H-34M-44 63H-34"/><path d="M-20 29H43M-20 46H29M-20 63H36" opacity=".68"/></g></g></g>'
    )
    place = 'transform="translate(104-38) scale(.8)"'
    return (
        f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1040 300"><defs>{defs}</defs><g {place}>{mark}</g>{silk()}'
        f"<g {place}>{light}</g>{sheets}{record}</svg>\n"
    )


if __name__ == "__main__":
    (ASSETS / "pictures").mkdir(parents=True, exist_ok=True)
    (ASSETS / "pictures" / "hall-silk-still.svg").write_text(picture(), "utf-8")
