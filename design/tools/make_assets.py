"""Draws the site's icons and its share picture from the logo, the picture on Home and the tokens.

  python3 design/tools/make_assets.py

Needs the playwright package and Google Chrome. It writes into assets/exports:
  favicon.svg            the small icon for browsers that take a drawing
  favicon.ico            the same at 16, 32 and 48 pixels, for older browsers
  apple-touch-icon.png   180 pixels, for a home screen
  logo-512.png           the logo for search engines
  share.png              1200 by 630, shown when a link to the site is sent
Change a master, not a file in exports.
"""

import asyncio
import csv
import re
import struct
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from tokens import DESIGN, css_color, load  # noqa: E402

from playwright.async_api import async_playwright  # noqa: E402

ASSETS = DESIGN / "assets"
OUT = ASSETS / "exports"
FONT = ASSETS / "fonts" / "space-grotesk-latin-wght.woff2"
with (DESIGN / "copy/en.csv").open(newline="") as deck:
    headline = next(row["text"] for row in csv.DictReader(deck) if row["key"] == "home.headline")
HEADLINE = headline.split(" out ", 1)[0], "out " + headline.split(" out ", 1)[1]
# Where the mark stands in a square of 128. On a large tile the empty square inside the C is in the middle, as on the
# finished profile pictures. A small icon has no room to spare, so there the mark goes close to the edges.
LARGE = "translate(10.875 10.875) scale(1.0625)"
SMALL = "translate(-3.2 -2) scale(1.32)"


def drawing(name, theme, themes):
    """Returns an SVG with this theme's colors in place of the variables."""
    text = (ASSETS / name).read_text("utf-8").strip()

    known = {
        path.replace(".", "-"): css_color(token["final"])
        for path, token in themes[theme].items()
        if token["type"] == "color"
    }
    return re.sub(r"var\(--([a-z-]+)\)", lambda m: known[m.group(1)], text)


def shapes(svg):
    return re.search(r"<svg[^>]*>(.*)</svg>", svg, re.S).group(1)


def tile(theme, themes, place):
    ground = css_color(themes[theme]["color.background.page"]["final"])
    return (
        f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 128 128"><path fill="{ground}" d="M0 0H128V128H0Z"/>'
        f'<g transform="{place}">{shapes(drawing("logo/mark.svg", theme, themes))}</g></svg>\n'
    )


def share(theme, themes):
    role = {
        path: css_color(token["final"]) for path, token in themes[theme].items() if token["type"] == "color"
    }
    hall = drawing("pictures/hall-silk-still.svg", theme, themes)
    return f"""<!doctype html><meta charset="utf-8"><style>
@font-face{{font-family:"Space Grotesk";src:url("{FONT.as_uri()}") format("woff2");font-weight:300 700}}
*{{margin:0;box-sizing:border-box}} body{{width:1200px;height:630px;overflow:hidden;background:{role['color.background.page']};color:{role['color.text.primary']};
font-family:"Space Grotesk";display:grid;grid-template-rows:auto auto 1fr;justify-items:center;padding-top:42px}}
.name{{display:flex;align-items:center;gap:20px}} .name .mark{{width:52px}} .name .word{{width:236px}}
h1{{font-weight:600;font-size:84px;line-height:1.03;letter-spacing:-.05em;text-align:center;margin-top:26px}}
.hall{{width:1120px;align-self:end;margin-bottom:-12px}} .hall svg{{width:100%;display:block;overflow:visible}}
</style><div class="name"><div class="mark">{drawing("logo/mark.svg", theme, themes)}</div><div class="word">{drawing("logo/name.svg", theme, themes)}</div></div>
<h1>{HEADLINE[0]}<br>{HEADLINE[1]}</h1><div class="hall">{hall}</div>"""


async def picture(browser, html, width, height, path):
    page = await browser.new_page(viewport={"width": width, "height": height}, device_scale_factor=1)
    if "file:" in html:
        await open_file(page, html, path)
    else:
        await page.emulate_media(color_scheme="light")
        await page.set_content(html)
    await page.evaluate("document.fonts.ready")
    data = await page.screenshot(path=str(path) if path else None, omit_background=not path)
    await page.close()
    return data


async def open_file(page, html, path):
    """A page that loads the font from disk must itself come from disk."""
    source = path.with_suffix(".html")
    source.write_text(html, "utf-8")
    await page.goto(source.as_uri())
    source.unlink()


def on_page(svg, size):
    return (
        f"<!doctype html><style>*{{margin:0}}svg{{display:block;width:{size}px;height:{size}px}}</style>{svg}"
    )


def ico(pictures):
    """An .ico file is a small table followed by one PNG for each size."""
    head = struct.pack("<HHH", 0, 1, len(pictures))
    table, body, offset = b"", b"", 6 + 16 * len(pictures)
    for size, data in pictures:
        table += struct.pack("<BBBBHHII", size, size, 0, 0, 1, 32, len(data), offset)
        body += data
        offset += len(data)
    return head + table + body


async def main():
    _, themes = load()
    OUT.mkdir(parents=True, exist_ok=True)
    # Default to the day mark for tabs that ignore media queries. Do not paint a tile behind it.
    day, night = [shapes(drawing("logo/mark.svg", t, themes)) for t in ("light", "dark")]
    inks = re.findall('fill="(.*?)"', night)
    icon = (
        f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 128 128">'
        f"<style>@media(prefers-color-scheme:dark){{polygon:first-child{{fill:{inks[0]}}}polygon:last-child{{fill:{inks[1]}}}}}</style>"
        f'<g transform="{SMALL}">{day}</g></svg>'
    )
    large = tile("dark", themes, LARGE)
    (OUT / "favicon.svg").write_text(icon, "utf-8")
    async with async_playwright() as play:
        browser = await play.chromium.launch(channel="chrome", args=["--disable-gpu"])
        small = [
            (size, await picture(browser, on_page(icon, size), size, size, None)) for size in (16, 32, 48)
        ]
        (OUT / "favicon.ico").write_bytes(ico(small))
        await picture(browser, on_page(large, 180), 180, 180, OUT / "apple-touch-icon.png")
        await picture(browser, on_page(large, 512), 512, 512, OUT / "logo-512.png")
        await picture(browser, share("dark", themes), 1200, 630, OUT / "share.png")
        await browser.close()
    for path in sorted(OUT.iterdir()):
        print(path.name, path.stat().st_size)


if __name__ == "__main__":
    asyncio.run(main())
