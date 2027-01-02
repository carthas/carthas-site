"""Compare executable contexts and the response policy with independent source bytes."""

from base64 import b64encode
from hashlib import sha256
from html.parser import HTMLParser
import json
import re
import subprocess

from checks.build import font_file
from checks.inputs import DESIGN

ADDRESSES = {"href", "src", "srcset", "action", "formaction", "poster", "data", "ping", "cite", "xlink:href"}
RULES = "https://carthas.com/speculation-rules.json"
ADDRESS = re.compile(r"(?:/(?!/)|#|https://|mailto:)[^\s\\\x00-\x1f\x7f-\x9f]*")


class Blocks(HTMLParser):
    def __init__(self):
        super().__init__()
        self.blocks = {"style": [], "script": []}
        self.kind = None
        self.head = False

    def handle_starttag(self, tag, attrs):
        if any(name.startswith("on") or name == "style" for name, _ in attrs):
            raise ValueError("Inline attribute")
        values = dict(attrs)
        addresses = [value for name, value in attrs if name in ADDRESSES]
        if tag == "meta" and values.get("property", values.get("name")) in {
            "og:url",
            "og:image",
            "twitter:image",
        }:
            addresses.append(values.get("content"))
        if not all(ADDRESS.fullmatch(value or "") for value in addresses):
            raise ValueError("Unchecked address")
        if tag == "img" and not (values.get("alt") or "").strip():
            raise ValueError("Missing image alternative")
        if tag == "head":
            self.head = True
        if tag in self.blocks:
            if tag == "script" and attrs == [("type", "application/ld+json")]:
                self.kind = "json"
            elif attrs or not self.head:
                raise ValueError("Unexpected script or style context")
            else:
                self.kind = tag
                self.blocks[tag].append("")

    def handle_data(self, data):
        if self.kind == "json":
            json.loads(data)
        elif self.kind:
            self.blocks[self.kind][-1] += data

    def handle_endtag(self, tag):
        if tag == "head":
            self.head = False
        if tag in self.blocks:
            self.kind = None


SHEETS = {"home": "home"} | dict.fromkeys(
    ("work", "case-study", "project-preview", "services", "about"), "work"
)


def sheet(name):
    return (DESIGN / f"tokens/generated/{name}.css").read_text().partition("*/")[2].strip()


def approved_head(screen="home"):
    # Read the approved sheet here, not through the site's code, so a wrong page cannot approve itself.
    css = sheet("site").replace("/fonts/space-grotesk-latin-wght.woff2", "/" + font_file(), 1)
    scripts = [subprocess.check_output(["node", "site/theme.ts"]).decode()]
    if screen == "contact":
        scripts.append(subprocess.check_output(["node", "site/form-script.ts"]).decode())
    if screen in ("contact", "contact-failed"):
        return {"style": [css, sheet("contact")], "script": scripts}
    return {"style": [css, sheet(SHEETS[screen])] if screen in SHEETS else [css], "script": scripts}


def validate(html, policy, expected):
    blocks = Blocks()
    blocks.feed(html.decode())
    blocks.close()
    if blocks.blocks != expected:
        raise ValueError("Inline blocks differ from compiled bytes")
    directives = {
        "default-src": "'none'",
        "object-src": "'none'",
        "frame-ancestors": "'none'",
        "base-uri": "'none'",
        "worker-src": "'none'",
        "form-action": "'self'",
        "connect-src": "'self'",
        "font-src": "'self'",
        "img-src": "'self'",
    }
    for kind, values in expected.items():
        # Static pages share the site, Home and Work hashes. Each form has its own exact policy.
        shared = kind == "style" and sheet("contact") not in values
        if shared:
            values = [values[0], *(sheet(name) for name in set(SHEETS.values()))]
        hashes = ["'sha256-" + b64encode(sha256(value.encode()).digest()).decode() + "'" for value in values]
        sources = (sorted(hashes) if shared else hashes) + [RULES] * (kind == "script")
        directives[kind + "-src"] = " ".join(sources) or "'none'"
    actual = [entry.strip().split(" ", 1) for entry in policy.split(";")]
    if len(actual) != len(directives) or dict(actual) != directives:
        raise ValueError("Unexpected response policy")
