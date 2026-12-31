"""The built pages on a test origin, which only the isolated browsers see."""

from functools import cache
from urllib.parse import urlsplit

from checks import build
from checks.components import STAGED

ORIGIN = "https://carthas.test"
LATER = "/later/"
inventory = cache(build.inventory)


def address(path):
    """Where serve() answers with this page file, public or staged."""
    root, start = (STAGED, LATER) if path.is_relative_to(STAGED) else (build.DIST, "/")
    return ORIGIN + start + path.relative_to(root).as_posix().removesuffix("index.html")


def serve(route):
    """Return each answer, because a route of the async browser has to await it."""
    url = urlsplit(route.request.url)
    path = url.path + ("index.html" if url.path.endswith("/") else "")
    if url.hostname != urlsplit(ORIGIN).hostname:
        return route.abort()
    if path.startswith(LATER):
        return route.fulfill(path=STAGED / path.removeprefix(LATER))
    if path.lstrip("/") not in inventory():
        return route.abort()
    return route.fulfill(path=build.DIST / path.lstrip("/"))
