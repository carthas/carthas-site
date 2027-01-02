"""What each page tells search engines and link previews, read from the built files against the design's own records."""

from datetime import datetime
from html.parser import HTMLParser
import json
import os
from pathlib import Path
import subprocess
import tomllib
from xml.etree import ElementTree

import pytest

from checks import build, inputs

ORIGIN = "https://carthas.com"
DECK = {row["key"]: row["text"] for row in inputs.table("copy/en.csv")}
PROFILE = tomllib.loads((inputs.DESIGN / "copy/profile.toml").read_text())
HIDDEN = {"not-found", "contact-sent"}


def projects():
    return [json.loads(p.read_text()) for p in sorted((inputs.DESIGN / "content/work").glob("*/index.json"))]


class Head(HTMLParser):
    """The named values of a page's head, each as often as it stands there, and the headings of its body."""

    def __init__(self, name, root=build.DIST):
        super().__init__()
        self.values, self.data, self.headings, self.tag = {}, [], 0, None
        self.feed((root / name).read_text())
        self.close()

    def handle_starttag(self, tag, attrs):
        values = dict(attrs)
        self.tag = tag if tag != "script" or values.get("type") == "application/ld+json" else None
        self.headings += tag == "h1"
        if tag == "meta" and "content" in values:
            self.add(values.get("name") or values.get("property"), values["content"])
        elif tag == "link":
            self.add(values["rel"], values["href"])
        elif tag == "html":
            self.add("lang", values.get("lang"))

    def handle_data(self, data):
        if self.tag == "title" and "title" not in self.values:
            self.add("title", data)
        elif self.tag == "script":
            self.data.append(json.loads(data))

    def handle_endtag(self, tag):
        self.tag = None

    def add(self, name, value):
        self.values.setdefault(name, []).append(value)


def texts(name, screen):
    """The approved title and description of a page."""
    record = next((p for p in projects() if f"work/{p['slug']}/" in name), {})
    app = next((app["name"] for app in build.apps() if f"apps/{app['slug']}/" in name), None)
    return tuple(
        DECK[f"{screen}.screen.{part}"].format(
            title=record.get("title"), description=record.get("description"), app=app
        )
        for part in ("title", "description")
    )


def test_AC_app_80_heads():
    """AC-app-80: each page names itself once, by its approved words and its one address."""
    titles, descriptions = [], []
    for name, screen in build.routes():
        head = Head(name)
        title, description = texts(name, screen)
        address = ORIGIN + "/" + name.removesuffix("index.html")
        shown = {
            "lang": "en-US",
            "title": title,
            "description": description,
            "og:title": title,
            "og:description": description,
            "og:site_name": "Carthas",
            "og:type": "article" if screen == "case-study" else "website",
            "twitter:card": "summary_large_image",
        }
        # A result page or a missing one has no address of its own to offer.
        listed = {"robots": "noindex"} if screen in HIDDEN else {"canonical": address, "og:url": address}
        for key in (*shown, "robots", "canonical", "og:url"):
            value = (shown | listed).get(key)
            assert head.values.get(key) == ([value] if value else None), (name, key)
        assert head.headings == 1, name
        assert len(title) <= 60 and 70 <= len(description) <= 160, name
        titles.append(title)
        descriptions.append(description)
    assert len(set(titles)) == len(set(descriptions)) == len(titles)
    assert all(len(project["title"]) <= 50 for project in projects())


def test_AC_app_81_structured_data():
    """AC-app-81: who Carthas is on Home, who is behind it on About, and the article with its place on a case study."""
    logo = ORIGIN + "/" + build.asset_file(next(s for s in build.artwork() if s.name == "logo-512.png"))
    share = ORIGIN + "/" + build.asset_file(next(s for s in build.artwork() if s.name == "share.png"))
    company = {
        "@type": "Organization",
        "@id": ORIGIN + "/#organization",
        "name": "Carthas",
        "url": ORIGIN + "/",
        "logo": logo,
        "email": PROFILE["email"],
    }
    person = {
        "@type": "Person",
        "@id": ORIGIN + "/about/#person",
        "name": DECK["about.name"],
        "url": ORIGIN + "/about/",
        "sameAs": [PROFILE["github_url"], PROFILE["linkedin_url"]],
        "worksFor": company,
    }
    website = {
        "@type": "WebSite",
        "@id": ORIGIN + "/#website",
        "name": "Carthas",
        "url": ORIGIN + "/",
        "inLanguage": "en-US",
        "publisher": {"@id": company["@id"]},
    }
    dates = sitemap()
    expected = {"index.html": [company, website], "about/index.html": [person]}
    for project in projects():
        if project["status"] != "working":
            continue
        address = f"{ORIGIN}/work/{project['slug']}/"
        article = {
            "@type": "Article",
            "headline": project["title"],
            "description": project["description"],
            "url": address,
            "inLanguage": "en-US",
            "image": share,
            "dateModified": dates[address],
            "author": person,
            "publisher": company,
        }
        steps = [("Work", ORIGIN + "/work/"), (project["name"], address)]
        trail = {
            "@type": "BreadcrumbList",
            "itemListElement": [
                {"@type": "ListItem", "position": at, "name": name, "item": item}
                for at, (name, item) in enumerate(steps, 1)
            ],
        }
        expected[f"work/{project['slug']}/index.html"] = [article, trail]
    assert len(expected) >= 3
    for name, _ in build.routes():
        graph = expected.get(name)
        assert Head(name).data == (
            [{"@context": "https://schema.org", "@graph": graph}] if graph else []
        ), name


def sitemap():
    entries = ElementTree.parse(build.DIST / "sitemap.xml").getroot()
    found = [(entry.findtext("{*}loc"), entry.findtext("{*}lastmod")) for entry in entries]
    assert len(dict(found)) == len(found)
    return dict(found)


def test_AC_app_81_sitemap():
    """AC-app-81: each page that may be indexed, dated by the newest commit to its words, never by the build clock."""

    def records(*statuses):
        return [f"design/content/work/{p['slug']}/index.json" for p in projects() if p["status"] in statuses]

    own = {
        "work": records("working", "in-planning"),
        "about": records("working"),
        "apps": [f"design/content/apps/{app['slug']}/index.json" for app in build.apps() if app["listed"]],
    }
    expected = {}
    for name, screen in build.routes():
        if screen in HIDDEN:
            continue
        # /work/<slug>/ and /apps/<slug>/<page>/ each show one record.
        kind, _, rest = name.partition("/")
        found = [f"design/content/{kind}/{rest.split('/')[0]}/index.json"] if "/" in rest else []
        dates = [
            subprocess.check_output(["git", "log", "--format=%cI", "--", file], text=True).split()
            for file in (
                "site/data/generated/en.json",
                "site/data/generated/profile.json",
                *(own.get(screen) or found),
            )
        ]
        assert all(dates), name
        newest = max(datetime.fromisoformat(date) for group in dates for date in group)
        expected[ORIGIN + "/" + name.removesuffix("index.html")] = newest
    assert {address: datetime.fromisoformat(date) for address, date in sitemap().items()} == expected


def test_AC_app_81_latest_relevant_date(tmp_path):
    """AC-app-81: the later of the shared words and the page's own records decides, whatever else changed after them."""
    deck, one, two = "site/data/generated/en.json", "design/content/one.json", "design/content/two.json"
    first = ("site/data/generated/profile.json", deck, one, two)
    commits = {1: first, 2: (one,), 3: (two,), 5: ("README.md",)}
    author = {
        f"GIT_{role}_{part}": "check@example.com"
        for role in ("AUTHOR", "COMMITTER")
        for part in ("NAME", "EMAIL")
    }

    def git(*args, **extra):
        command = ["git", "-c", "commit.gpgsign=false", "-c", "core.hooksPath=/dev/null", *args]
        subprocess.run(command, cwd=tmp_path, check=True, env=os.environ | author | extra)

    def dated(*files):
        module = (inputs.SITE / "changed.ts").resolve().as_uri()
        code = f"import {{ changed }} from {json.dumps(module)}; console.log(changed({json.dumps(files)}))"
        return subprocess.check_output(
            ["node", "--input-type=module", "-e", code], cwd=tmp_path, text=True, stderr=subprocess.PIPE
        )[:10]

    def commit(day, files):
        for file in files:
            Path(tmp_path, file).parent.mkdir(parents=True, exist_ok=True)
            Path(tmp_path, file).write_text(str(day))
        git("add", ".")
        at = f"2026-01-0{day}T12:00:00+00:00"
        git("commit", "-qm", str(day), GIT_COMMITTER_DATE=at, GIT_AUTHOR_DATE=at)

    git("init", "-q")
    for day, files in commits.items():
        commit(day, files)
    assert [dated(), dated(one), dated(two), dated(one, two)] == [
        "2026-01-01",
        "2026-01-02",
        "2026-01-03",
        "2026-01-03",
    ]
    commit(6, (deck,))
    assert dated(one) == "2026-01-06"
    with pytest.raises(subprocess.CalledProcessError):
        dated("design/content/moved.json")
