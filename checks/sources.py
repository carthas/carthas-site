"""Guard direct presentation literals, not data flow. checks/templates.ts reviews the templates' markup."""

from pathlib import Path
import re

from checks.inputs import GENERATED, SITE

STYLE = re.compile(
    r"(?<![\w-])(?:#[a-f\d]{3,4}(?:[a-f\d]{2}){0,2}\b|(?:rgba?|hsla?|hwb|oklch|oklab|lab|lch|color)\("
    r"|\d*\.?\d+(?:(?:px|r?em|ch|pt|[sdl]?v[wh]|vmin|vmax|ms|s)\b|%)"
    r"|(?:color|background|fill|stroke)\s*[:=]\s*['\"]?(?!(?:inherit|currentcolor|transparent|none|var|url)\b)[a-z]+\b)",
    re.I,
)
TIMER = re.compile(r"\b(?:setTimeout|setInterval)\s*\(.*?,\s*\d+\s*\)", re.S)
WORDS = re.compile(
    r"""(?:\.(?:textContent|innerText|innerHTML|outerHTML|title|placeholder|alt|ariaLabel)\s*="""
    r"""|\b(?:createTextNode|alert|confirm|setCustomValidity)\s*\("""
    r"""|insertAdjacentText\([^,]+,|setAttribute\(\s*['"](?:aria-label|alt|title|placeholder)['"]\s*,)\s*['"`][^'"`]"""
)


def violations(path, source):
    if path.suffix == ".html":
        return ["use an Astro template"]
    errors = []
    if path.suffix == ".css" and re.search(r"""\bcontent\s*:\s*['"][^'"]""", source):
        errors.append("visible text")
    if STYLE.search(source):
        errors.append("style literal")
    if path.suffix == ".ts":
        if TIMER.search(source):
            errors.append("duration")
        if WORDS.search(source):
            errors.append("visible text")
    return errors


def review():
    for root in (SITE, Path("worker")):
        for path in root.rglob("*"):
            if not path.is_file() or any(path.is_relative_to(SITE / x) for x in GENERATED):
                continue
            if path.name == "package.json" or path.suffix in {".js", ".mjs", ".cjs"}:
                yield f"{path}: use TypeScript; packages belong in the root package.json"
            if path.suffix in {".astro", ".css", ".html", ".ts"}:
                for issue in violations(path, path.read_text()):
                    yield f"{path}: {issue}"
