"""The built pages on a test origin, which only the isolated browsers see."""

from functools import cache
from urllib.parse import urlsplit

from checks import build
from checks.components import STAGED
from checks.stages import ROOT as STAGES

ORIGIN = "https://carthas.test"
# A whole site needs an origin of its own, since its links start at the root.
ORIGINS = {stage: f"https://{stage}.carthas.test" for stage in ("before", "listed")}
LATER = "/later/"
inventory = cache(build.inventory)


def address(path):
    """Where serve() answers with this page file, public or staged."""
    for stage, origin in ORIGINS.items():
        if path.is_relative_to(STAGES / stage):
            return origin + "/" + path.relative_to(STAGES / stage).as_posix().removesuffix("index.html")
    root, start = (STAGED, LATER) if path.is_relative_to(STAGED) else (build.DIST, "/")
    return ORIGIN + start + path.relative_to(root).as_posix().removesuffix("index.html")


def serve(route):
    """Return each answer, because a route of the async browser has to await it."""
    url = urlsplit(route.request.url)
    path = url.path + ("index.html" if url.path.endswith("/") else "")
    for stage, origin in ORIGINS.items():
        if url.hostname == urlsplit(origin).hostname:
            file = STAGES / stage / path.lstrip("/")
            return route.fulfill(path=file) if file.is_file() else route.abort()
    if url.hostname != urlsplit(ORIGIN).hostname:
        return route.abort()
    if path.startswith(LATER):
        return route.fulfill(path=STAGED / path.removeprefix(LATER))
    if path.lstrip("/") not in inventory():
        return route.abort()
    return route.fulfill(path=build.DIST / path.lstrip("/"))
