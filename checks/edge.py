"""Exercise the checked package on the local Workers runtime, never a remote target."""

from collections import deque
from contextlib import contextmanager
from http.client import HTTPConnection
import os
import re
import signal
import subprocess
from threading import Thread

from hosting.tools import WRANGLER


@contextmanager
def local_worker(root):
    with subprocess.Popen(
        [
            WRANGLER,
            "dev",
            "--local",
            "--ip",
            "127.0.0.1",
            "--port",
            "0",
            "--inspector-port",
            "0",
            "--show-interactive-dev-session=false",
        ],
        cwd=root,
        start_new_session=True,
        stdin=subprocess.DEVNULL,
        stdout=subprocess.PIPE,
        stderr=subprocess.STDOUT,
        text=True,
        env={**os.environ, "WRANGLER_SEND_METRICS": "false"},
    ) as process:
        try:
            for line in process.stdout:
                if match := re.search(r"Ready on http://127.0.0.1:(\d+)", line):
                    # Wrangler logs every request. Unread, a full pipe stops it from exiting.
                    reader = Thread(target=deque, args=(process.stdout, 0), daemon=True)
                    reader.start()
                    yield int(match[1]), process.pid
                    return
                print(line, end="")
            raise RuntimeError("Wrangler stopped before readiness")
        finally:
            if process.poll() is None:
                os.killpg(process.pid, signal.SIGTERM)
            process.wait(timeout=10)


def get(port, path, headers=None):
    connection = HTTPConnection("127.0.0.1", port, timeout=10)
    try:
        connection.request("GET", path, headers=headers or {})
        response = connection.getresponse()
        return response.status, {k.lower(): v for k, v in response.getheaders()}, response.read()
    finally:
        connection.close()
