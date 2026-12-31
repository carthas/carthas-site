"""Frozen Silk poses. Geometry in the drawing's own coordinate system, not CSS pixels."""

import math
from draw_hall import color, silk_thread, short, PHASE


def clamp(n):
    return min(1, max(n, 0))


def smooth(n):
    x = clamp(n)
    return x * x * (3 - 2 * x)


def pose(source, t):
    # One deterministic clock, after scroll travel settles. Keep the initial strike, spark, pulse and flare from the master.
    threads = []
    for i in range(72):
        u = i / 71
        bright = i % 8 == 0
        opacity = 0.64 if bright else 0.16 + 0.45 * (0.5 + 0.5 * math.cos(11 * u - PHASE * 1.25))
        ink = color("hall-silk-shine" if bright else "hall-silk")
        threads.append(
            f'<path fill="none" stroke="{ink}" stroke-width="{1.4 if bright else 1}" opacity="{short(opacity)}" d="{silk_thread(u)}"/>'
        )
    start = source.index('<g fill="none" stroke-width="1.2">')
    end = source.index('<g transform="translate(104-38)', start)
    source = source[:start] + "".join(threads) + source[end:]
    for i, (x, y, angle) in enumerate([(184, 134, -23), (236, 139, -6), (289, 153, 12)]):
        h = clamp((t - 0.05 - i * 0.077) * 2.8)
        p = smooth(h)
        r = smooth((t - 0.7 - i * 0.054) * 6.8)
        at = f"translate({x} {y}) rotate({angle})"
        if r:
            new = at + f' scale({short(.84+.06*r)})" opacity="{short(.3*r)}'
        else:
            transform = f"translate({short(x+(391-x)*p)} {short(y+(143-y)*p-24*math.sin(h*math.pi))}) rotate({short(angle*(1-p))})"
            new = transform + f' scale({short(1-.985*p,4)})" opacity="{short(1-smooth(4*h-3))}'
        source = source.replace(at, new)
    fade = smooth((t - 0.46) * 4.5)
    g = math.sin(-1.65)
    source = source.replace(
        "translate(826 142)", f"translate(826 {short(142-5.5*g)}) rotate({short(-.65*g)})"
    )
    source = source.replace(
        'class="record"',
        f'class="record" opacity="{short(.26+.74*fade)}" transform="translate({short((fade-1)*42)} 0) scale({short(.83+.17*fade)})"',
    )
    if t < 0.64:
        source = source.replace('class="tick"', 'class="tick" visibility="hidden"')
    q = clamp((t - 0.83) / 0.16)
    if 0 < q < 1:
        x = -150 + 300 * q
        glint = f'<clipPath id="shine"><use href="#hall-record"/></clipPath><path clip-path="url(#shine)" fill="{color("hall-core")}" stroke="none" opacity="{short(.3*math.sin(math.pi*q))}" d="M{x-12} 97H{x+8}L{x+46} -97H{x+26}ZM{x+18} 97H{x+23}L{x+61} -97H{x+56}Z"/>'
        source = source.replace("</g></g></svg>", glint + "</g></g></svg>")
    bits = []
    for i in range(44):
        a = clamp((t - 0.16 - i % 11 * 0.019) * 2)
        if not 0 < a < 1:
            continue
        x = 268 + 560 * a
        y = (
            143
            + (1 - clamp(a * 4)) * 66 * math.sin(55 * i)
            + math.sin(17 * a + i * 1.62) * 12
            + min(605 - x, 0) * 0.26
            + clamp((a - 0.84) * 6.25) * (50 + 68 * math.cos(i * 4))
        )
        ink = color((("hall-silk", "hall-fragment") if x < 540 else ("hall-beam", "accent-rest"))[i % 2])
        bits.append(
            f'<path d="M-3-2H3V2H-3Z" fill="{ink}" transform="translate({short(x)} {short(y)}) rotate({short(i*53+a*180)})" opacity="{short(clamp(min(a,1-a)*8))}"/>'
        )
    return source.replace("</svg>", "".join(bits) + "</svg>"), fade


def study(kind):
    """Original, painting-free sizing fixtures. Not the reader's art or the owner's portrait."""
    if kind == "portrait":
        return '<svg aria-hidden="true" viewBox="0 0 280 350"><circle cx="140" cy="129" r="71" fill="var(--color-background-message)"/><path d="M0 350Q0 224 140 224T280 350Z" fill="var(--color-background-message)"/></svg>'
    top = {"offline": 335, "update-stopped": 254, "undo": 147}[kind]
    parts = [f'<path d="M0 0H360V{top}H0Z" fill="{color("background-message")}"/>']
    for i in range(11):
        parts.append(
            f'<path fill="none" stroke="{color("line-control")}" d="M0 {top-i*9}Q90 0 180 {top//2}T360 {top-i*9}"/>'
        )
    for y, w in [(top + 27, 258), (top + 51, 180), (top + 82, 112)]:
        parts.append(
            f'<path stroke="{color("text-secondary")}" stroke-width="{12 if w>130 else 6}" d="M22 {y}h{w}"/>'
        )
    band = {"offline": 560, "update-stopped": 478, "undo": 655}[kind]
    for y in range(top + 136, 710, 66):
        if band - 32 <= y <= band + 60:
            continue
        parts.append(f'<path stroke="{color("line-divider")}" stroke-width="6" d="M22 {y}h184m-184 15h117"/>')
    parts.append(
        f'<path fill="{color("background-message")}" d="M20 {band}h320v44H20Z"/><path stroke="{color("accent-rest")}" stroke-width="6" d="M36 {band+22}h144m88 0h48"/>'
    )
    return '<svg aria-hidden="true" viewBox="0 0 360 780">' + "".join(parts) + "</svg>"
