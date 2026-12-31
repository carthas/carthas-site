"""Proves check_items_4_5_7.py: breaks one thing at a time in a copy and shows that the program reports it.

python3 design/tools/check_items_4_5_7_samples.py [the design folder]
"""

import re
import shutil
import sys
import tempfile
from concurrent.futures import ProcessPoolExecutor
from pathlib import Path

TOOLS = Path(__file__).resolve().parent
sys.path.insert(0, str(TOOLS))
import check_items_4_5_7 as program  # noqa: E402

FOLDER = Path(sys.argv[1]) if sys.argv[1:] else TOOLS.parent
DARK, LIGHT, BASE = (f"tokens/{name}.tokens.json" for name in ("dark", "light", "base"))
PAIRS, CSS, PARTS, SEEN, ASSETS = (
    "tokens/contrast.csv",
    "components/components.css",
    "components.csv",
    "components/measured.csv",
    "assets.csv",
)
ELEMENTS = "elements.csv"
GONE = "the file is taken away"
BROKEN = [  # what is wrong, the file, what to find, what to put there, words that must be reported
    (
        "a role that only one theme has",
        DARK,
        r'"focus": \{\s*"mark"',
        '"focus": {"ring"',
        "color.focus.mark is only in one theme",
    ),
    (
        "a reference to a raw color that is not there",
        LIGHT,
        r"\{raw\.paper\.100\}",
        "{raw.paper.101}",
        "raw.paper.101: no such token",
    ),
    (
        "an outline too pale by day",
        LIGHT,
        r"(\"control\": \{[^}]*?)\{raw\.[a-z]+\.\d+\}",
        r"\1{raw.paper.300}",
        "color.line.control on color.background.page is 1.",
    ),
    (
        "a pair listed for a role that is not there",
        PAIRS,
        r"color\.logo\.diamond",
        "color.logo.dot",
        "color.logo.dot on color.background.page: no such role",
    ),
    ("a pair listed twice", PAIRS, r"(color\.logo\.mark,.*\n)", r"\1\1", "is listed twice"),
    (
        "a pair on a component that is not listed",
        PAIRS,
        r"color\.text\.secondary,color\.background\.message,.*\n",
        "",
        "which contrast.csv does not list",
    ),
    (
        "a color typed in a component",
        CSS,
        r"color: var\(--color-error-text\)",
        "color: #ff4fa3",
        "#ff4fa3 is typed",
    ),
    ("a size typed in a component", CSS, r"gap: var\(--space-9\)", "gap: 32px", "32px is typed"),
    (
        "a time typed in a component",
        CSS,
        r"animation: dot var\(--motion-dots\)",
        "animation: dot 1200ms",
        "1200ms is typed",
    ),
    (
        "a token name that does not exist",
        CSS,
        r"var\(--space-13\)",
        "var(--space-15)",
        "--space-15 is no token",
    ),
    (
        "a width that names no token",
        CSS,
        r"\{breakpoint\.hall-small\}",
        "{breakpoint.hall-tiny}",
        "no token breakpoint.hall-tiny",
    ),
    (
        "a token changed without running the generator",
        BASE,
        r'("dots": \{[^}]*?"value": )\d+',
        r"\g<1>1100",
        "is not what the generator writes",
    ),
    (
        "a generated file changed by hand",
        "tokens/generated/contact.css",
        r"\.chat",
        ".talk",
        "contact.css:1: is not what the generator writes",
    ),
    (
        "a component without a row for a state",
        PARTS,
        r"primary-button,send,loading,.*\n",
        "",
        "primary-button.send has no row for loading",
    ),
    (
        "a state twice",
        PARTS,
        r"(primary-button,send,hover,.*\n)",
        r"\1\1",
        "primary-button.send has hover twice",
    ),
    (
        "a no without its reason",
        PARTS,
        r"(skip-link,page,hover,no,)[^,\n]*",
        r"\1",
        "skip-link.page says no to hover without a reason",
    ),
    (
        "a state that was never drawn",
        PARTS,
        r"message,visitor,default,yes",
        "message,guest,default,yes",
        "message.guest.default is not drawn or measured",
    ),
    (
        "a drawn state without a row",
        SEEN,
        r"(?m)^message\.visitor\.default,",
        "message.guest.default,",
        "message.guest.default belongs to no row",
    ),
    (
        "a component without its default state",
        PARTS,
        r"message,visitor,default,yes",
        "message,visitors,default,yes",
        "message.visitor has no row for default",
    ),
    (
        "a token in a row that does not exist",
        PARTS,
        r"color\.background\.message",
        "color.background.bubble",
        "color.background.bubble, which is no token",
    ),
    (
        "a color typed in a row",
        PARTS,
        r"(primary-button,[a-z]+,default,yes,\"?)",
        r"\1#75D6FF ",
        "gives a value in looks",
    ),
    (
        "an element without a component",
        ELEMENTS,
        r"(home\.pause,control,)[^,]*",
        r"\1",
        "home.pause names no component",
    ),
    (
        "an element with a component that is not there",
        ELEMENTS,
        r"(home\.pause,control,)[^,]*",
        r"\1round-button.stop",
        "round-button.stop, which components.csv does not have",
    ),
    (
        "a button that is too low to press",
        SEEN,
        r"(quiet-button\.[a-z-]+\.default,night,normal,\d+ by )44",
        r"\g<1>32",
        "under 44",
    ),
    (
        "an icon that does not exist",
        "assets/icons/pause.svg",
        GONE,
        "",
        "assets/icons/pause.svg does not exist",
    ),
    ("an icon off the grid", "assets/icons/moon.svg", r"0 0 24 24", "0 0 20 20", "is not on the grid of 24"),
    (
        "an icon with its own color",
        "assets/icons/sun.svg",
        r"<svg ",
        '<svg fill="#ffffff" ',
        "carries its own color",
    ),
    (
        "a font without its license",
        "assets/fonts/OFL-Space-Grotesk.txt",
        GONE,
        "",
        "OFL-Space-Grotesk.txt does not exist",
    ),
    (
        "an export that is missing",
        "assets/exports/apple-touch-icon.png",
        GONE,
        "",
        "apple-touch-icon.png does not exist",
    ),
    (
        "an export in the wrong size",
        "assets/exports/logo-512.png",
        "assets/exports/share.png",
        "",
        "logo-512.png is (1200, 630)",
    ),
    ("an asset without a source", ASSETS, r"Drawn for Carthas,", ",", "leaves source blank"),
    (
        "a later portrait without a description",
        ASSETS,
        r"about\.photo\.portrait",
        "about.photo.missing",
        "takes its words from about.photo.missing",
    ),
    (
        "a picture that waits without a reason",
        ASSETS,
        r"Waiting: [^,\n]+",
        "Later",
        "waits, and does not say for what",
    ),
    ("a file that no row owns", ASSETS, r"icon-sun,.*\n", "", "assets/icons/sun.svg has no row"),
    (
        "an asset that nothing uses",
        ASSETS,
        r"round-button\.pause",
        "round-button.stop",
        "used by round-button.stop, which does not exist",
    ),
]


def run(sample=None):
    with tempfile.TemporaryDirectory() as folder:
        design = Path(folder) / "design"
        shutil.copytree(FOLDER, design, ignore=shutil.ignore_patterns("__pycache__", "tools", "mockups"))
        if sample:
            path = design / sample[1]
            if sample[2] == GONE:
                path.unlink()
            elif path.suffix == ".png":
                shutil.copy(design / sample[2], path)
            else:
                text = path.read_text("utf-8")
                broken, changed = re.subn(sample[2], sample[3], text, count=1)
                if not changed or broken == text:
                    return ["the sample changed nothing"]
                path.write_text(broken, "utf-8")
        return program.check(design)


if __name__ == "__main__":
    with ProcessPoolExecutor(6) as pool:
        clean, *results = pool.map(run, [None, *BROKEN])
    print("unmodified design:", clean or "no failure")
    missed = 0
    for (what, *_, words), got in zip(BROKEN, results):
        hits = [line for line in got if words in line]
        missed += not hits
        print("caught" if hits else "MISSED", "-", what, "->", hits[0] if hits else got[:2])
    print(f"{len(BROKEN) - missed} of {len(BROKEN)} broken samples caught")
    sys.exit(bool(clean or missed))
