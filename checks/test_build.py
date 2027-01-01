"""The scaffold's portion of AC-app-78 and AC-app-79. No deployment fixtures."""

from itertools import combinations
import json
from pathlib import Path
import re
import shutil
import subprocess
import tomllib
from xml.etree import ElementTree

import pytest

from checks import build, inputs, sources
from checks.toolchain import BIN, PACKAGES, TOOLS, chrome


def test_AC_app_78_packages():
    for path in ("public", "site/public"):
        assert not Path(path).exists(), path
    locked = tomllib.loads(Path("uv.lock").read_text())
    packages = {p["name"] for p in locked["package"]}
    assert not packages.intersection({"pillow", "workers-py", "pyodide", "pywrangler"})
    pins = {name: TOOLS[name] for name in ("node", "wrangler", "lighthouse")}
    for name, pin in (pins | PACKAGES["dependencies"] | PACKAGES["devDependencies"]).items():
        version = pin.split(".")
        assert len(version) == 3 and all(part.isdecimal() for part in version), name
    # A plain npm ci, as the README gives it, must not run package install scripts either.
    assert subprocess.check_output(["npm", "config", "get", "ignore-scripts"], text=True).strip() == "true"
    assert not list(sources.review())


@pytest.mark.parametrize("target", ["site", "site/assets/scripts", "worker"])
def test_AC_app_78_strict(target):
    command = ["tsc", "--project", target]
    config = json.loads(subprocess.check_output([*command, "--showConfig"]))
    assert config["compilerOptions"]["strict"]
    assert config["files"]
    if target == "site":
        # The compiler alone cannot read templates.
        command = [
            BIN / "astro-check",
            "--tsconfig",
            "site/tsconfig.json",
            "--minimumFailingSeverity",
            "warning",
        ]
    subprocess.run(command, check=True)


def test_AC_app_78_inventory():
    """All subsets of the opening files, with and without one unlisted design file."""
    expected = {p.relative_to(build.DIST).as_posix() for p in build.DIST.rglob("*") if p.is_file()}
    build.require_inventory(build.DIST)
    assert "index.html" in expected
    manifest = build.inventory()
    # Keep the exponential part bounded when pages start adding more assets.
    sample = sorted(expected)[:15]
    fixed = expected.difference(sample)
    for size in range(len(sample) + 1):
        for selection in combinations(sample, size):
            files = fixed.union(selection)
            if files != expected:
                with pytest.raises(ValueError):
                    build.require_files(files, manifest)
            with pytest.raises(ValueError):
                build.require_files(files | {"design/screens.csv"}, manifest)


def test_AC_app_81_opening_sitemap():
    """The nine indexable opening slots share the deck's committed date, not the build clock."""
    sitemap = ElementTree.parse(build.DIST / "sitemap.xml")
    expected = {
        "https://carthas.com/" + path.removesuffix("index.html")
        for path, screen in build.routes()
        if screen not in {"not-found", "contact-sent"}
    }
    assert sorted(entry.findtext("{*}loc") for entry in sitemap.getroot()) == sorted(expected)
    committed = subprocess.check_output(
        ["git", "log", "-1", "--format=%cI", "--", "site/data/generated/en.json"], text=True
    ).strip()
    assert committed and {entry.findtext("{*}lastmod") for entry in sitemap.getroot()} == {committed}


def test_AC_app_78_bad_output(tmp_path):
    root = tmp_path / "dist"
    shutil.copytree(build.DIST, root)
    home = root / "index.html"
    home.write_bytes(b"")
    with pytest.raises(ValueError, match="index.html"):
        build.require_inventory(root)
    home.unlink()
    home.symlink_to((build.DIST / "index.html").resolve())
    with pytest.raises(ValueError, match="index.html"):
        build.require_inventory(root)


def test_AC_app_79_generation(tmp_path):
    """Regeneration must catch every missing, changed or obsolete app input."""
    assert not inputs.stale(inputs.SITE)
    inputs.write(tmp_path)
    assert not inputs.stale(tmp_path)
    for path in sorted(tmp_path.rglob("*")):
        if not path.is_file():
            continue
        expected = {path.relative_to(tmp_path)}
        content = path.read_bytes()
        path.unlink()
        assert inputs.stale(tmp_path) == expected
        path.write_bytes(content[:-1])
        assert inputs.stale(tmp_path) == expected
        path.write_bytes(content)
    extra = Path("assets/generated/pictures/diagram.svg")
    shutil.copyfile(inputs.DESIGN / "content/work/lesswrong-reader/diagram.svg", tmp_path / extra)
    assert inputs.stale(tmp_path) == {extra}


def test_AC_app_01_deck():
    deck = json.loads((inputs.SITE / "data/generated/en.json").read_text())
    for row in inputs.table("copy/en.csv"):
        value = deck[row["key"]]
        assert (value[row["plural"]] if row["plural"] else value) == row["text"]


def test_AC_app_01_and_79_literals():
    """Scaffold guard: direct design values belong to the generated inputs."""
    deck = json.loads((inputs.SITE / "data/generated/en.json").read_text())
    label = deck["common.menu-work"]
    rules = (inputs.DESIGN / "tokens/generated/tokens.css").read_text()
    for key in ("size-target", "motion-tint"):
        literal = rules.split(f"--{key}:")[1].split(";")[0]
        assert sources.violations(Path("site.css"), f"body {{ --{key}: {literal}; }}")
    color = rules.split("--color-text-primary:light-dark(")[1].split(",")[0]
    assert sources.violations(Path("site.css"), f"body{{color:{color}}}")
    assert sources.violations(Path("site/components/TopBar.astro"), f"<a style='color:{color}'></a>")
    assert sources.violations(Path("header.html"), f"<a>{label}</a>")
    tokens = (inputs.DESIGN / "tokens/generated/tokens.ts").read_text()
    wait = tokens.split("connect: ")[1].split(",")[0]
    for script in [f'link.textContent = "{label}";', f"setTimeout(show, {wait});"]:
        assert sources.violations(Path("contact.ts"), script)
    assert not sources.violations(Path("theme.ts"), (inputs.DESIGN / "tools/theme.ts").read_text())


def test_AC_app_78_79_templates():
    result = subprocess.run(["node", "--test", "checks/templates.test.ts"], capture_output=True, text=True)
    assert result.returncode == 0, result.stdout + result.stderr


def test_AC_app_79_drawing_rights(staged):
    """Each drawing inside a page is, byte for byte, a file whose source and license assets.csv gives."""

    def shapes(markup):
        return re.findall(r"<svg\b[^>]*>(.*?)</svg>", markup, re.S)

    owned = {
        shape
        for row in inputs.table("assets.csv")
        if row["file"].endswith(".svg")
        for shape in shapes((inputs.DESIGN / row["file"]).read_text())
    }
    drawn = {path: shapes(path.read_text()) for root in (build.DIST, staged) for path in root.rglob("*.html")}
    assert all(drawn[build.DIST / path] for path, _ in build.routes())
    assert not {path.as_posix() for path, found in drawn.items() if not owned.issuperset(found)}


def test_AC_app_140_other_browser(monkeypatch, tmp_path):
    """A Chrome of the pinned version with other bytes stops the run instead of measuring."""
    name, version = "Google Chrome for Testing", TOOLS["chrome"]["version"]
    folder = tmp_path / f"Contents/Frameworks/{name} Framework.framework/Versions" / version
    folder.mkdir(parents=True)
    (folder / f"{name} Framework").write_bytes(b"another build")
    monkeypatch.setenv("TEST_CHROME", str(tmp_path))
    with pytest.raises(RuntimeError, match="Unpinned Chrome"):
        chrome()
