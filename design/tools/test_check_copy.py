"""Breaks the real copy file once for each rule, and expects check_copy.py to say so.

    python3 test_check_copy.py

The rules come from the hand-off's copy item, the search plan (titles of at most 60 characters, descriptions
of 70 to 160), the accessibility plan (its keys stay) and the owner's answers (no projects on Home, no cause
for a failure, no claim that is not real)."""

import copy
import unittest

from check_copy import check, load

REAL = load()


def row(data, key, plural=""):
    return next(r for r in data["copy"] if r["key"] == key and r["plural"] == plural)


def words(data, key, text):
    row(data, key).update(text=text, longest_example=text)


BREAKS = {
    "1 home.intro: no text": lambda d: words(d, "home.intro", " "),
    "1 contact.lead: unknown kind slogan": lambda d: row(d, "contact.lead").update(kind="slogan"),
    "1 case-study.title: placeholders differ": lambda d: row(d, "case-study.title").update(
        placeholders="{name}"
    ),
    "1 app-support.title: the longest example is not": lambda d: row(d, "app-support.title").update(
        longest_example="LessWrong Reader help"
    ),
    "1 contact.chat-length.left: plural forms": lambda d: d["copy"].remove(
        row(d, "contact.chat-length.left", "one")
    ),
    "1 a key stands twice": lambda d: d["copy"].append(dict(row(d, "home.intro"))),
    "2 services.pricing: has no words": lambda d: d["copy"].remove(row(d, "services.pricing")),
    "2 home.slogan: no element uses it": lambda d: d["copy"].append(
        dict(row(d, "home.intro"), key="home.slogan")
    ),
    "2 privacy: has no page description": lambda d: d["copy"].remove(row(d, "privacy.screen.description")),
    "2 home.copyright: its shared key common.copyright is missing": lambda d: d["copy"].remove(
        row(d, "common.copyright")
    ),
    "3 contact.clear-chat: contact.clear-chat.stays is missing": lambda d: d["copy"].remove(
        row(d, "contact.clear-chat.stays")
    ),
    "3 contact.spoken.back: the accessibility plan's key is gone": lambda d: d["copy"].remove(
        row(d, "contact.spoken.back")
    ),
    "4 common.menu-services: longer than 12": lambda d: words(d, "common.menu-services", "All our services"),
    "5 lesswrong-reader: its page title is over 60": lambda d: d["projects"]["lesswrong-reader"].update(
        title="Keep reading long essays on a train when the signal drops"
    ),
    "5 about.screen.title: does not end with Carthas": lambda d: words(d, "about.screen.title", "About"),
    "5 work.screen.description: 9 characters": lambda d: words(d, "work.screen.description", "Our work."),
    "5 privacy.screen.description-with-chat: 9 characters": lambda d: words(
        d, "privacy.screen.description-with-chat", "Our chat."
    ),
    ": the same title or description": lambda d: words(d, "apps.screen.title", "Work - Carthas"),
    "6 home.headline: an exclamation mark": lambda d: words(d, "home.headline", "Take the busywork out!"),
    "6 services.fits: a straight quotation mark": lambda d: words(
        d, "services.fits", "It fits a team's day."
    ),
    "6 services.fits: avoided word": lambda d: words(d, "services.fits", "Our solutions fit any team."),
    "6 about.story.why: a name that stays out": lambda d: words(
        d, "about.story.why", "We build Carthas Mail."
    ),
    "6 services.fits: write the negative out": lambda d: words(d, "services.fits", "It isn’t for everyone."),
    "6 services.fits: 26 words": lambda d: words(
        d,
        "services.fits",
        "It fits a team that types the same facts twice, chases answers by phone or works where the signal is poor or falls back on paper.",
    ),
    "7 about.story.why: a number": lambda d: words(d, "about.story.why", "We saved 40 teams time."),
    "7 contact.offline: names a cause": lambda d: words(
        d, "contact.offline", "The chat reached its daily limit."
    ),
    "7 home.intro: Home names a project": lambda d: words(d, "home.intro", "We made LessWrong Reader."),
    "8 ('home.service-first'": lambda d: words(d, "services.service-first-heading", "One shared record."),
    # Visitor notices describe the confirmed event, not its inverse or a prediction.
    "8 contact.joined.joined: differs": lambda d: words(
        d, "contact.joined.joined", row(d, "contact.joined.left")["text"]
    ),
    "8 contact.joined.left: differs": lambda d: words(
        d, "contact.joined.left", row(d, "contact.joined.joined")["text"]
    ),
    "8 common.theme-switch: differs": lambda d: words(d, "common.theme-switch", "Switch theme"),
}


class Rules(unittest.TestCase):
    def test_the_real_copy_passes(self):
        self.assertEqual([], check(**REAL))

    def test_each_break_is_found(self):
        for expected, damage in BREAKS.items():
            with self.subTest(expected):
                data = copy.deepcopy(REAL)
                damage(data)
                failures = check(**data)
                self.assertTrue(any(expected in f for f in failures), failures[:5])


if __name__ == "__main__":
    unittest.main()
