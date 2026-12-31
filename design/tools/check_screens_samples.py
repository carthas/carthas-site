"""Break the sources of one page at a time and show that the check reports it."""

from check_screens import source_issues, S, F, P
from tempfile import TemporaryDirectory
from pathlib import Path
from shutil import copy

with TemporaryDirectory() as tmp:
    here = Path(tmp)
    for src in (
        S / "home.html",
        S / "home.css",
        F / "home.full.json",
        P / "home.full.light.html",
        P / "home.full.dark.html",
    ):
        copy(src, here)

    def expect(rule):
        actual = source_issues("home", "full", here, here, here)
        assert len(actual) == 1 and rule in actual[0], actual
        print("caught", actual[0])

    assert not source_issues("home", "full", here, here, here)
    light = here / "home.full.light.html"
    light.write_text(light.read_text().replace("One reference.", "One example."))
    expect("rule 6:")
    (here / "home.full.json").unlink()
    expect("rule 5:")
    copy(F / "home.full.json", here)
    (here / "home.css").unlink()
    expect("rule 1:")
