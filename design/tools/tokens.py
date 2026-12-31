"""Reads the token files: joins base with one theme and follows every reference. Standard library only."""

import json
import re
from pathlib import Path

DESIGN = Path(__file__).resolve().parent.parent
EXT = "com.carthas"
THEMES = ("light", "dark")
REFERENCE = re.compile(r"^\{([^{}]+)\}$")


class TokenError(Exception):
    """A token file that cannot be read, named with the token at fault."""


def flatten(tree, prefix="", kind=None, out=None):
    """Returns {path: {"type", "value", "description", "ext"}} for one file. The type is inherited from groups."""
    out = {} if out is None else out
    kind = tree.get("$type", kind)
    for key, node in tree.items():
        if key.startswith("$"):
            continue
        if not isinstance(node, dict) or re.search(r"[.{}]", key):
            raise TokenError(f"{prefix}{key}: not a token or a group, or a name with . {{ }}")
        path = prefix + key
        if "$value" in node:
            own = node.get("$type", kind)
            if own is None:
                raise TokenError(f"{path}: no type")
            out[path] = {
                "type": own,
                "value": node["$value"],
                "description": node.get("$description", ""),
                "ext": node.get("$extensions", {}).get(EXT, {}),
            }
        else:
            flatten(node, path + ".", kind, out)
    return out


def resolve(tokens, value, trail=()):
    """Follows references, also inside composite values, and refuses unknown names and circles."""
    if isinstance(value, str):
        match = REFERENCE.match(value)
        if not match:
            return value
        name = match.group(1)
        if name in trail:
            raise TokenError(f"{' > '.join(trail + (name,))}: a circle")
        if name not in tokens:
            raise TokenError(f"{name}: no such token")
        return resolve(tokens, tokens[name]["value"], trail + (name,))
    if isinstance(value, dict):
        return {k: resolve(tokens, v, trail) for k, v in value.items()}
    if isinstance(value, list):
        return [resolve(tokens, v, trail) for v in value]
    return value


def load(design=DESIGN):
    """Returns (base, {"light": ..., "dark": ...}); every token carries its resolved value as "final"."""
    folder = Path(design) / "tokens"
    files = {
        name: flatten(json.loads((folder / f"{name}.tokens.json").read_text("utf-8")))
        for name in ("base",) + THEMES
    }
    for theme in THEMES:
        twice = set(files[theme]) & set(files["base"])
        if twice:
            raise TokenError(f"{theme}: {sorted(twice)[0]} is also in base")
        everything = {**files["base"], **files[theme]}
        for name in (theme, "base"):
            for token in files[name].values():
                token["final"] = resolve(everything, token["value"])
    return files["base"], {theme: files[theme] for theme in THEMES}


def css_color(value):
    """A color as short as CSS allows: hex, or hex with two more digits when it lets light through."""
    text = value["hex"].lower()
    alpha = value.get("alpha", 1)
    if alpha != 1:
        text += format(round(alpha * 255), "02x")
    if len(text) in (7, 9) and all(text[i] == text[i + 1] for i in range(1, len(text), 2)):
        text = "#" + text[1::2]
    return text


def number(value):
    """3.0 becomes 3, and 0.5 becomes .5"""
    text = f"{value:.5f}".rstrip("0").rstrip(".")
    return re.sub(r"^(-?)0\.", r"\1.", text) or "0"


def css_dimension(value):
    return "0" if value["value"] == 0 else number(value["value"]) + value["unit"]


def channel(part):
    return part / 12.92 if part <= 0.04045 else ((part + 0.055) / 1.055) ** 2.4


def luminance(value):
    text = value["hex"].lstrip("#")
    red, green, blue = (channel(int(text[i : i + 2], 16) / 255) for i in (0, 2, 4))
    return 0.2126 * red + 0.7152 * green + 0.0722 * blue


def contrast(one, two):
    """The ratio of WCAG 2.2 for two opaque colors."""
    high, low = sorted((luminance(one), luminance(two)), reverse=True)
    return (high + 0.05) / (low + 0.05)
