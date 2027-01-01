"""Compile the small screen templates to file links. No forms submit and no scripts run."""

import csv
import html
import json
import string
import tomllib
from datetime import date as calendar_date
from tokens import DESIGN as D, load
from generate import with_breakpoints
from screen_art import pose, study

M = D / "mockups"
F = M / "fixtures"
S = M / "screens"
P = M / "prototype"
esc = html.escape


def rows(file):
    with open(file, encoding="utf-8") as f:
        return list(csv.DictReader(f))


def fixture(key):
    return json.loads((F / f"{key}.json").read_text())


def asset(name, cls=""):
    text = (D / "assets" / name).read_text().strip()
    return text.replace("<svg ", f'<svg aria-hidden="true" class="{cls}" ', 1)


WORDS = {(r["key"], r["plural"]): r["text"] for r in rows(D / "copy/en.csv")}
SITE = fixture("site")
PROFILE = tomllib.loads((D / "copy/profile.toml").read_text())
PROJECTS = {
    p.parent.name: json.loads(p.read_text(encoding="utf-8"))
    for p in (D / "content/work").glob("*/index.json")
}
PHOTOS = tomllib.loads((D / "content/work/lesswrong-reader/pictures-later.toml").read_text())["pictures"]
SCREENS = {r["screen"]: r["name"] for r in rows(D / "screens.csv")}
STATES = [(r["screen"], r["state"]) for r in rows(D / "states.csv") if r["happens"] == "yes"]
EXTRA = {
    "contact": [
        "reply",
        "recap",
        "thanks",
        "thanks-no-address",
        "again",
        "after-join",
        "deleting",
        "over",
        "retry",
        "first",
        "write",
        "offline-filled",
    ],
    "home": ["glint", "midway", "listed"],
}


def say(k, **kwargs):
    form = ("one" if kwargs["count"] == 1 else "other") if "count" in kwargs else ""
    return esc(WORDS[k, form].format(**kwargs))


def page_name(dest, mode):
    page, _, anchor = dest.partition("#")
    if "." not in page:
        page += "." + {"contact": "empty", "home": "full-opening"}.get(page, "full")
    return f"{page}.{mode}.html" + ("#" + anchor if anchor else "")


class Page:
    def __init__(self, p, state, mode):
        self.p, self.state, self.mode = p, state, mode
        variant = {
            "glint": "full",
            "midway": "full",
            "listed": "full",
            "reply": "full",
            "recap": "full",
            "thanks": "full",
            "thanks-no-address": "full",
            "again": "full",
            "after-join": "full-joined",
            "deleting": "empty",
            "over": "long-data",
            "first": "empty",
            "write": "full-writing",
            "offline-filled": "offline",
            "retry": "offline-not-sent",
        }
        self.f = fixture(f"{p}.{variant.get(state,state)}")
        self.project = PROJECTS.get(self.f.get("project"), {})
        self.app = fixture("app") if p.startswith("app") else {}
        self.title = say(p + ".screen.title", title=self.project.get("title"), app=self.app.get("name"))
        self.seen = {}

    def tag(self, key):
        k = self.p + "." + key
        self.seen[k] = n = self.seen.get(k, 0) + 1
        return f'id="{k}{"--"+str(n) if n>1 else ""}" data-element="{k}"'

    def item(self, k, content, cls="", el="p", attrs=""):
        return f'<{el} {self.tag(k)} class="{cls}" {attrs}>{content}</{el}>'

    def text(self, k, cls="", el="p", **vals):
        return self.item(k, say(self.p + "." + k, **vals), cls, el)

    def heading(self, k="title", variant="", **vals):
        return self.item(k, say(self.p + "." + k, **vals), "page-heading " + variant, "h1", 'tabindex="-1"')

    def link(self, k, dest, label=None, cls="text-link action", attrs=""):
        href = dest if dest.startswith(("#", "mailto:", "https:")) else page_name(dest, self.mode)
        label = label if label is not None else say(self.p + "." + k)
        return self.item(k, label, cls, "a", f'href="{esc(href)}" ' + attrs)

    def mail(self, k="email-address", cls="text-link sentence"):
        support = self.p.startswith("app-") and k == "email-address"
        addr = SITE["support_email"] if support else PROFILE["email"]
        return self.link(
            k,
            "mailto:" + addr,
            "<span>" + say("common.email-link", email=addr).replace("@", "@<wbr>") + "</span>",
            cls,
        )

    def cta(self, k="get-started"):
        return self.link(k, "contact", cls="primary-button")

    def close(self):
        q = (
            self.text("closing-question", "section-heading statement", "h2")
            if self.p in ("home", "project-preview", "case-study")
            else ""
        )
        mail = (
            self.mail("closing-email", "text-link bar")
            if self.p in ("about", "services", "case-study")
            else ""
        )
        return (
            '<section class="part center close">'
            + q
            + self.cta("closing-get-started" if self.p == "home" else "get-started")
            + mail
            + "</section>"
        )

    def chrome(self):
        page = {
            "project-preview": "work",
            "case-study": "work",
            "contact-sent": "contact",
            "contact-failed": "contact",
        }.get(self.p, self.p)
        title = "headline" if self.p == "home" else "title"
        top = self.link("skip-link", f"#{self.p}.{title}", say("common.skip-link"), "skip-link")
        brand = self.link(
            "brand",
            "home",
            asset("logo/mark.svg", "mark") + asset("logo/name.svg", "name"),
            "brand-link",
            f'aria-label="{say("common.brand")}"',
        )
        menu = ""
        current = 'aria-current="page"' if page == self.p else 'aria-current="true"'
        for name in ("work", "services", "about", "contact"):
            k = "menu-" + name
            menu += (
                "<li>"
                + self.link(k, name, say("common." + k), "menu-link", current if name == page else "")
                + "</li>"
            )
        switch = ""
        if self.state != "offline-no-script" and self.p != "contact-failed":
            icon = "moon" if self.mode == "dark" else "sun"
            dest = page_name(self.p + "." + self.state, "light" if self.mode == "dark" else "dark")
            switch = self.item(
                "theme-switch",
                f'<span>{asset("icons/"+icon+".svg",icon)}</span>',
                "round-button",
                "a",
                f'role="button" aria-pressed="{str(self.mode=="dark").lower()}" aria-label="{say("common.theme-switch")}" href="{dest}"',
            )
        return (
            top
            + f'<header class="top-bar page">{brand}<nav><ul role="list">{menu}</ul></nav>{switch}</header>'
        )

    def footer(self):
        info = self.item("copyright", say("common.copyright"), "", "span")
        links = self.link("footer-privacy", "privacy", say("common.footer-privacy"), "text-link bar")
        if self.app or self.state == "listed":
            links += self.link("footer-apps", "apps", say("common.footer-apps"), "text-link bar")
        return f'<footer class="page-footer page">{info}<div>{links}{self.mail("footer-email","text-link bar")}</div></footer>'

    def home(self):
        start = self.heading("headline", "display") + self.text("intro", "text-intro") + self.cta()
        s = self.state
        picture = asset("pictures/hall-silk-still.svg", "still")
        mix = None
        pause = ""
        posture = ""
        if s not in ("full-still", "loading", "partial"):
            picture, mix = pose(picture, {"glint": 0.91, "midway": 0.5}.get(s, self.f["progress"]))
            stop = s == "full-paused"
            icon = "resume" if stop else "pause"
            label = say("home.pause.play" if stop else "home.pause.pause")
            pause = self.link(
                "pause",
                "home.full-rest" if stop else "home.full-paused",
                "<span>" + asset("icons/" + icon + ".svg") + "</span>",
                "round-button",
                f'role="button" aria-label="{label}"',
            )
        elif s == "loading":
            posture = 'data-pose="opening"'
        art = self.item(
            "hall", picture, "", "div", f'role="img" aria-label="{say("home.hall")}" tabindex="-1"'
        )

        def statement(k, target, strength):
            style = "" if mix is None else f'style="--strength:{round(strength*100)}%"'
            return self.link(
                k,
                "services#services." + target,
                cls="large-link" + (" blend" if style else ""),
                attrs=style,
            )

        links = (
            statement("service-first", "service-first-heading", 1 - (mix or 0))
            + statement("service-second", "service-second-heading", mix or 0)
            + self.link("see-our-work", "work")
        )
        return (
            f'<section class="center hero">{start}<div class="hall-picture" {posture}>{art}{pause}</div></section><section class="part lines">{links}</section>'
            + self.close()
        )

    def work(self):
        title = self.heading() + self.text("intro", "text-intro")
        items = ""
        for project in sorted(PROJECTS.values(), key=lambda x: x["order"]):
            ready = project["status"] == "working"
            dest = (
                "case-study"
                if ready
                else "project-preview" + (".full-carthas" if project["slug"] == "carthas-app" else "")
            )
            key = "project-case-study" if ready else "project-preview"
            name = self.link(key, dest, say("work." + key, project=project["name"]), "large-link")
            problem = self.text("project-problem", "text-quiet", problem=project["problem"])
            status = ""
            if ready and self.f["numbers"]:
                n = project["numbers"][0]
                status = self.item(
                    "project-number",
                    f'<strong>{esc(n["value"])}</strong> {esc(n["label"])}',
                    "number compact",
                )
            elif not ready:
                status = self.item("project-status", say("common.in-planning"), "status-label")
            items += f'<li class="project-row"><h2>{name}</h2>{problem}{status}</li>'
        return f'<div class="page-top">{title}</div><ul role="list" class="projects">{items}</ul>'

    def gallery(self):
        out = ""
        for i, photo in enumerate(PHOTOS):
            name = photo["file"].split(".")[0]
            alt = photo["alt"]
            if self.state == "loading" or (self.state == "partial" and i == 1):
                inside = f'<span class="words">{esc(alt)}</span>' if self.state == "partial" else ""
            else:
                inside = study(name)
            out += f'<figure class="picture-box app-screen"><div class="frame" role="img" aria-label="{esc(alt)}">{inside}</div><figcaption>{esc(photo["caption"])}</figcaption></figure>'
        return self.item("pictures", out, "pictures", "div")

    def project_page(self):
        j = self.project
        case = self.p == "case-study"
        title = self.heading(title=j["title"]) + self.text("name", "text-name", project=j["name"])
        if case:
            title += "".join(self.item(k, esc(j[k]), "text-quiet") for k in ("ownership", "availability"))
        else:
            title += self.item("status", say("common.in-planning"), "status-label page-status")
        out = f'<div class="page-top">{title}</div>'
        if self.f.get("numbers"):
            d = calendar_date.fromisoformat(j["measured_on"])
            date = f"{d:%B} {d.day}, {d.year}"
            n = "".join(
                f'<li class="number"><strong>{esc(x["value"])}</strong> {esc(x["label"])}</li>'
                for x in j["numbers"]
            )
            out += (
                '<section class="wide-part">'
                + self.item("numbers", n, "numbers", "ul", 'role="list"')
                + self.text("numbers-measured", "text-note", date=date, note=j["measured_note"])
                + "</section>"
            )

        def section(key):
            value = (
                ", ".join(j[key]) + "." if key == "stack" else j["problem_text" if key == "problem" else key]
            )
            return (
                '<section class="part case">'
                + self.text(key + "-heading", "section-heading", "h2")
                + self.item(key, esc(value), "text-paragraph" if key != "stack" else "")
                + "</section>"
            )

        out += section("problem")
        if case:
            out += (
                section("limits")
                + '<section class="part wide-part">'
                + self.text("built-heading", "section-heading", "h2")
            )
            art = asset("pictures/diagram-lesswrong-reader.svg", "wide") + asset(
                "pictures/diagram-lesswrong-reader-tall.svg", "tall"
            )
            out += self.item(
                "diagram", art, "diagram", "div", f'role="img" aria-label="{esc(j["diagram_text"])}"'
            )
            if self.f["pictures"]:
                out += self.gallery()
            pairs = "".join(
                f'<li><h3>{esc(x["heading"])}</h3><p>{esc(x["reason"])}</p></li>' for x in j["decisions"]
            )
            out += self.item("decisions", pairs, "pair-list", "ul", 'role="list"') + "</section>"
            for field in ("result", "meaning", "stack"):
                out += section(field)
        else:
            out += '<section class="part case planned">' + self.text(
                "planned-heading", "section-heading", "h2"
            )
            points = "".join(f"<li>{esc(x)}</li>" for x in j["planned"])
            out += (
                self.item(
                    "planned",
                    f'<ul class="plain-list" role="list">{points}</ul><p class="text-quiet">{esc(j["planned_close"])}</p>',
                    "",
                    "div",
                )
                + "</section>"
            )
        return out + self.close()

    def services(self):
        out = '<div class="page-top">' + self.heading() + '</div><div class="services">'
        for n in ("first", "second"):
            k = "service-" + n
            out += '<section class="reading-text">' + self.item(
                k + "-heading",
                say("services." + k + "-heading"),
                "section-heading statement",
                "h2",
                'tabindex="-1"',
            )
            text = "".join(
                f'<p class="{"" if part=="problem" else "text-quiet"}">{say("services."+k+"."+part)}</p>'
                for part in ("problem", "fix", "build")
            )
            out += self.item(k, text, "column service-detail", "div") + "</section>"
        out += (
            '<div class="reading-text">'
            + self.text("without-signal")
            + self.text("whole-stack")
            + "</div></div>"
        )
        out += (
            '<section class="part wide-part">'
            + self.text("how-heading", "section-heading statement", "h2")
            + '<ol class="steps" role="list">'
        )
        for k in ["how-plan", "how-build", "how-run"]:
            out += self.item(
                k, f'<h3>{say("services."+k+".name")}</h3><p>{say("services."+k)}</p>', "step", "li"
            )
        out += (
            '</ol></section><section class="part case">'
            + self.text("fit-heading", "section-heading statement", "h2")
            + "".join(self.text(k) for k in ("fits", "does-not-fit", "pricing"))
            + "</section>"
        )
        return out + self.close()

    def about(self):
        person = WORDS["about.name", ""]
        alt = say("about.photo.portrait" if self.f["portrait"] else "about.photo", person=person)
        inside = asset("pictures/silk-about.svg")
        if self.state == "loading":
            inside = ""
        elif self.state == "partial":
            inside = f'<span class="words">{alt}</span>'
        elif self.f["portrait"]:
            inside = study("portrait")
        out = '<div class="page-top">' + self.heading() + '</div><div class="profile">'
        out += self.item(
            "photo",
            f'<div class="frame" role="img" aria-label="{alt}">{inside}</div>',
            "picture-box photo",
            "figure",
        )
        out += (
            '<div class="reading-text bio">'
            + self.text("name", "text-name", "h2")
            + self.item(
                "story",
                "".join(f'<p>{say("about.story."+k)}</p>' for k in ("who", "why", "where")),
                "stack",
                "div",
            )
            + "</div></div>"
        )
        out += '<section class="case skills">' + self.text(
            "skills-heading", "section-heading statement", "h2"
        )
        out += self.item(
            "skills",
            "".join(f'<p>{say("about.skills."+k)}</p>' for k in ("languages", "systems", "platforms")),
            "reading-text",
            "div",
        )
        link = say("about.case-study-links", project=PROJECTS["lesswrong-reader"]["name"])
        out += (
            f'<p class="text-quiet proof">{say("about.case-study-links.lead")} '
            + self.link("case-study-links", "case-study", link, "text-link sentence")
            + "</p>"
        )
        out += (
            '<div class="row">'
            + "".join(self.link(k, PROFILE[k + "_url"]) for k in self.f["profiles"])
            + "</div></section>"
        )
        return out + self.close()

    def messages(self):
        s = self.state
        name = WORDS["about.name", ""]
        log = fixture("conversation")
        n = {
            "reply": 4,
            "recap": len(log) - 2,
            "again": len(log) - 2,
            "thanks": len(log),
            "thanks-no-address": len(log),
            "after-join": 2,
        }.get(s, self.f["messages"])
        if s == "thanks-no-address":
            skipped = fixture("no-address")
            log[-3][1] = log[-3][1].replace(log[-4][1], say("contact.messages.skipped"))
            log[-4][1] = skipped["reply"]
            log[-2][1] = skipped["confirmation"]
            log[-1][1] = "thanks-no-address"
        if n == 200:
            from datetime import datetime, timedelta

            start = datetime(2026, 12, 29, 10, 45)
            log = log[:1] + [
                [*log[i % 2 + 1][:2], (start + timedelta(minutes=i)).strftime("%-I:%M %p")]
                for i in range(199)
            ]
        log = log[:n]
        if s in ("full-joined", "after-join"):
            log.extend([("event", self.f["arrival"], ""), ("person", self.f["person"], self.f["time"])])
            if s == "after-join":
                log.append(("you", fixture("conversation")[3][1], "2:08 PM"))
                log.append(("event", self.f["departure"], ""))
        items = ""
        for who, line, time in log:
            if who == "event":
                items += self.item(
                    "joined", say("contact.joined." + line, person=name), "message event", "li"
                )
                continue
            label = say("contact.messages." + who, person=name)
            if who == "you":
                label = f'<span class="spoken-line">{label}</span>'
            if time:
                label += f' <time>{say("contact.messages.time",time=time)}</time>'
            body = say("contact.messages." + line) if ("contact.messages." + line, "") in WORDS else esc(line)
            items += (
                f'<li class="message{" visitor" if who=="you" else ""}"><h2>{label}</h2><p>{body}</p></li>'
            )
        if s in ("full-writing", "write"):
            items += self.item("writing", "<i></i>" * 3, "writing-dots", "li", 'aria-hidden="true"')
        return self.item(
            "messages",
            f'<ol role="list" aria-label="{say("contact.messages")}">{items}</ol>',
            "",
            "div",
            f'tabindex="0" role="region" aria-label="{say("contact.messages")}"',
        )

    def chat(self):
        s = self.state
        joined = s in ("full-joined", "after-join")
        out = self.item(
            "agent-note", say("contact.agent-note.later" if joined else "contact.agent-note"), "text-hint"
        )
        out += (
            '<div class="message-list">'
            + self.messages()
            + '</div><div class="chat-write"><div class="text-field chat-field">'
        )
        draft = self.f.get("draft", "")
        if s == "over":
            draft += draft[:2]
        if s == "first":
            draft = fixture("message")["message"]
        out += self.item(
            "chat-message",
            esc(draft),
            "",
            "textarea",
            f'rows="1" aria-describedby="contact.agent-note" aria-label="{say("contact.chat-message")}" placeholder="{say("contact.chat-message.empty")}"',
        )
        if len(draft) >= 3800:
            kind = "over" if len(draft) > 4000 else "left"
            out += self.item(
                "chat-length",
                say("contact.chat-length." + kind, count=abs(4000 - len(draft))),
                "chat-length " + kind,
                "span",
            )
        target = {
            "empty": "contact.full",
            "loading": "contact.full",
            "first": "contact.full",
            "full": "contact.recap",
            "recap": "contact.thanks",
            "full-joined": "contact.after-join",
            "full-writing": "contact.full",
            "write": "contact.recap",
        }.get(s, "contact.recap")
        out += "</div>"
        if s == "over":
            out += self.item(
                "chat-send",
                say("contact.chat-send"),
                "primary-button send",
                "button",
                'aria-disabled="true"',
            )
        else:
            out += self.link("chat-send", target, cls="primary-button send")
        out += "</div>"
        if self.f["messages"] > 1:
            out += '<div class="delete-question">'
            if s == "full-delete":
                out += (
                    self.text("clear-question", "", "span")
                    + self.link("clear-confirm", "contact.empty", cls="quiet-button")
                    + self.link("clear-keep", "contact.full", cls="quiet-button")
                )
            else:
                out += f'<span>{say("contact.clear-chat.stays")}</span>' + self.link(
                    "clear-chat", "contact.full-delete", cls="quiet-button"
                )
            out += "</div>"
        return out

    def fields(self):
        data = self.f.get("form", {})
        if self.state == "offline-filled":
            data = fixture("message")
        out = f'<input {self.tag("trap")} class="unseen-field" tabindex="-1" aria-hidden="true" autocomplete="off">'
        for key in ("name", "email", "message"):
            bad = ""
            note = ""
            value = esc(data.get(key, ""))
            if self.state == "offline-wrong-field":
                k = key + "-problem"
                note = self.item(
                    k, say("contact." + k + (".empty" if key == "message" else "")), "field-problem", "span"
                )
                bad = f'aria-invalid="true" aria-describedby="contact.{k}"'
            if self.p == "contact" and key == "message":
                hints = ("contact.offline " if self.state != "offline-no-script" else "") + "contact.prompts"
                bad = (
                    bad.replace("contact.message-problem", "contact.message-problem " + hints)
                    if bad
                    else f'aria-describedby="{hints}"'
                )
            if self.p == "contact-failed" and self.f["reason"] == key:
                bad = 'aria-invalid="true" aria-describedby="contact-failed.reason"'
            if key == "message":
                box = self.item(key, value, "", "textarea", bad)
            else:
                box = f'<input {self.tag(key)} type="{"email" if key=="email" else "text"}" value="{value}" {bad}>'
            out += f'<div class="text-field"><label for="{self.p}.{key}">{say(self.p+"."+key)}</label>{note}{box}</div>'
        return out

    def contact(self):
        s = self.state
        offline = s.startswith("offline") or s == "retry"
        look = "form" if offline else "chat"
        outer = (
            '<div class="contact-page">'
            + self.heading(variant="small")
            + self.text("lead")
            + f'<div class="contact-panel" data-look="{look}">'
        )
        chat = "" if offline else '<section class="chat">' + self.chat() + "</section>"
        form = "" if s == "offline-no-script" else self.text("offline", "notice-line")
        form += self.text("prompts", "text-hint") + self.fields()
        target = {
            "offline": "contact-sent",
            "offline-no-script": "contact-failed.error-field",
            "offline-wrong-field": "contact.offline-filled",
        }.get(s, "contact-sent")
        form += '<div class="send-row">' + self.link("send", target, cls="primary-button send")
        if s in ("offline-not-sent", "retry"):
            form += self.text("send-problem", "notice-line send-problem")
        form += self.item("reply-promise", say("common.reply-promise"), "text-small") + "</div>"
        return (
            outer
            + chat
            + f'<div class="form"{"" if offline else " inert"}>{form}</div></div><p class="text-small">{self.mail()}</p><div {self.tag("spoken")} class="spoken-line" role="log" aria-live="polite"></div></div>'
        )

    def failed(self):
        return (
            '<div class="page-top">'
            + self.heading()
            + '</div><div class="case retry">'
            + self.item(
                "reason", say("contact-failed.reason." + self.f["reason"]), "notice-line send-problem"
            )
            + self.fields()
            + self.link("send-again", "contact-sent", cls="primary-button send")
            + "<p>"
            + self.mail()
            + "</p></div>"
        )

    def result(self):
        body = self.heading()
        if self.p == "contact-sent":
            body += self.item("reply-promise", say("common.reply-promise"), "text-intro")
            dest = ["work", "home"]
        else:
            dest = ["home", "work", "contact"]
        return (
            '<div class="page-top">'
            + body
            + '<div class="lines">'
            + "".join(
                self.link(d + "-link", d, say("common.menu-" + d) if d != "home" else None) for d in dest
            )
            + "</div></div>"
        )

    def privacy(self):
        out = '<div class="page-top">' + self.heading() + '</div><div class="reading-text">'
        words = ""
        for k, _ in WORDS:
            if k.startswith("privacy.statement.") and not k.endswith("phone-app"):
                words += (
                    f'<h2 class="section-heading reading">{say(k)}</h2>'
                    if k.endswith("-heading")
                    else f"<p>{say(k)}</p>"
                )
        return (
            out
            + self.item("statement", words, "reading-text", "div")
            + "<p>"
            + self.mail()
            + "</p>"
            + self.item(
                "effective-date", say("common.effective-date", date=SITE["privacy_date"]), "text-note"
            )
            + "</div>"
        )

    def apps(self):
        a = self.app
        name = a["name"]
        out = '<div class="page-top">' + self.heading(app=name)
        if self.p == "apps":
            out += (
                '</div><section class="case store">'
                + self.text("app-name", "section-heading statement", "h2", app=name)
                + self.item("app-purpose", esc(a["purpose"]), "text-quiet")
            )
            for k in self.f["stores"] + ["support-link", "privacy-link"]:
                # No invented store listing. Leave the site at a local endpoint in the study instead.
                dest = {"support-link": "app-support", "privacy-link": "app-privacy"}.get(
                    k, "#" + self.p + "." + k
                )
                out += self.link(
                    k, dest, say("apps." + k + ".label"), attrs=f'aria-label="{say("apps."+k,app=name)}"'
                )
            return out + "</section>"
        if self.p == "app-support":
            out += (
                self.item("purpose", esc(a["purpose"]), "text-intro")
                + "</div>"
                + self.item(
                    "questions",
                    "".join(f"<li><h2>{esc(q)}</h2><p>{esc(ans)}</p></li>" for q, ans in a["questions"]),
                    "pair-list",
                    "ul",
                    'role="list"',
                )
                + '<div class="case">'
                + self.item("devices", esc(a["devices"]))
            )
        else:
            out += '</div><div class="case">' + "".join(
                self.item(k, esc(a[k.replace("-", "_")])) for k in ("collects", "goes-to", "delete")
            )
        out += "<p>" + self.mail() + "</p>"
        if self.p == "app-privacy":
            out += self.item(
                "effective-date", say("common.effective-date", date=a["privacy_date"]), "text-note"
            )
        return out + "</div>"

    def render(self):
        top = self.chrome()
        method = {
            "case-study": "project_page",
            "project-preview": "project_page",
            "app-privacy": "apps",
            "app-support": "apps",
            "contact-sent": "result",
            "contact-failed": "failed",
            "not-found": "result",
        }.get(self.p, self.p)
        body = getattr(self, method)()
        template = string.Template((S / (self.p + ".html")).read_text())
        return template.substitute(
            theme=self.mode, title=self.title, state=self.state, top=top, body=body, foot=self.footer()
        )


def prepare():
    base, _ = load()
    generated = D / "tokens/generated"
    css = "\n".join(
        (generated / (k + ".css")).read_text() for k in ("site", "work", "home", "contact")
    ).replace('url("/fonts/', 'url("../../assets/fonts/')
    css += with_breakpoints((S / "arrangement.css").read_text(), base)
    # The approved illustration's aspect is also its maximum display width, independent of the page gutter.
    import xml.etree.ElementTree as ET

    width = ET.parse(D / "assets/pictures/hall-silk-still.svg").getroot().get("viewBox").split()[2]
    css += f"\n.hall-picture{{max-width:{width}px}}\n"
    (S / "site.css").write_text(css)
    for k in SCREENS:
        file = S / (k + ".css")
        if "{breakpoint." in file.read_text():
            file.rename(file.with_suffix(".source.css"))
        source = file.with_suffix(".source.css")
        if source.exists():
            file.write_text(with_breakpoints(source.read_text(), base))
    for p, s in STATES + [(name, x) for name, states in EXTRA.items() for x in states]:
        for mode in ("light", "dark"):
            (P / page_name(p + "." + s, mode)).write_text(Page(p, s, mode).render())
    index = """<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Carthas · Screen studies</title><link rel="stylesheet" href="../screens/site.css"><main class="page"><div class="case part"><h1 class="section-heading statement">Carthas screen studies</h1><p>Choose a starting page. Send steps through a sample conversation or a form result. It never sends your words. Use Back to retrace a step. The moon and sun switch modes. Pause and play show two frozen moments, not an animation.</p><p>These are drawings. Profile and email links lead outside. Store links stop before leaving. App pages use a fictional app. Later pictures are sizing studies, not cleared for publication.</p>"""
    start = """<div class="row"><a class="primary-button" href="home.full-opening.dark.html">Open Home</a><a class="text-link action" href="home.full-opening.light.html">Home in daylight</a></div>
    <nav class="stack"><h2 class="section-heading statement">Try a path</h2>
    <p><a class="text-link action" href="work.full.dark.html">Work</a> → LessWrong Reader → Get started</p>
    <p><a class="text-link action" href="contact.first.light.html">Chat</a> → Send → Send → Send</p>
    <p><a class="text-link action" href="contact.full-delete.dark.html">Delete a chat</a> → Keep or Delete</p>
    <p><a class="text-link action" href="contact.offline-wrong-field.light.html">Fix the form</a> → Send → Send</p>
    <p><a class="text-link action" href="contact.offline-no-script.dark.html">Without scripts</a> → Send → Send again</p>
    <p><a class="text-link action" href="home.listed.light.html">After a store listing</a> → Apps → Support</p></nav>"""
    index = index.replace("<p>Choose", start + "<p>Choose")
    for p in SCREENS:
        index += f'<section class="stack"><h2 class="section-heading">{esc(SCREENS[p])}</h2>'
        for n, s in STATES + [(p, x) for x in EXTRA.get(p, ())]:
            if p != n:
                continue
            label = {
                "full-carthas": "Carthas app",
                "offline-no-script": "Form without scripts",
                "full-pictures": "After permission",
                "full-photo": "Later portrait slot",
                "listed": "After store listing",
                "error-field": "Field error",
                "error-sending": "Sending error",
            }.get(s, s.replace("-", " ").capitalize())
            if p == "project-preview" and s == "full":
                label = esc(PROJECTS["home-inspection-app"]["name"])
            index += (
                f'<div class="row"><span>{label}</span>'
                + "".join(
                    f'<a class="text-link action" href="{page_name(p+"."+s,mode)}">{mode.title()}</a>'
                    for mode in ("light", "dark")
                )
                + "</div>"
            )
        index += "</section>"
    (P / "index.html").write_text(index + "</div></main></html>")


if __name__ == "__main__":
    prepare()
