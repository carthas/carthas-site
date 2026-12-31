"""Reproduce the macOS arm64 test tools on an ephemeral Actions runner."""

import hashlib
import os
from pathlib import Path
import platform
import shutil
import subprocess
import tempfile
from urllib.request import urlopen

from checks.toolchain import TOOLS


def extract(url, digest, directory):
    with tempfile.TemporaryDirectory() as tmp:
        archive = Path(tmp) / "archive"
        with urlopen(url, timeout=90) as source, archive.open("wb") as target:
            shutil.copyfileobj(source, target)
        with archive.open("rb") as stream:
            if hashlib.file_digest(stream, "sha256").hexdigest() != digest:
                raise ValueError(f"Integrity check failed: {url}")
        directory.mkdir()
        subprocess.run(["tar", "-xf", archive, "-C", directory], check=True)


def setup(root):
    if platform.system() != "Darwin" or platform.machine() != "arm64":
        raise RuntimeError("Expected a macOS arm64 runner")
    chrome = TOOLS["chrome"]
    extract(
        f"https://storage.googleapis.com/chrome-for-testing-public/{chrome['version']}/mac-arm64/chrome-mac-arm64.zip",
        chrome["testing-archive-sha256"],
        root / "browser",
    )
    with Path(os.environ["GITHUB_ENV"]).open("a") as env:
        print(f"TEST_CHROME={root}/browser/chrome-mac-arm64/Google Chrome for Testing.app", file=env)
        version = TOOLS["kotlin"]["compiler"]
        extract(
            f"https://github.com/JetBrains/kotlin/releases/download/v{version}/kotlin-compiler-{version}.zip",
            "81f0264c9073b5cbbdb3ff8418cf2c5dac076879fc156fa1a6462f5a5acc4420",
            root / "compiler",
        )
        extract(
            "https://github.com/adoptium/temurin25-binaries/releases/download/jdk-25.0.2%2B10/"
            "OpenJDK25U-jdk_aarch64_mac_hotspot_25.0.2_10.tar.gz",
            "74ff6e892924a49767c35eb61251b1969c03213819d51065d9b8f9e0238c4f97",
            root / "jdk",
        )
        (jdk,) = (root / "jdk").glob("*/Contents/Home")
        print(f"JAVA_HOME={jdk}", file=env)
        with Path(os.environ["GITHUB_PATH"]).open("a") as path:
            print(jdk / "bin", root / "compiler/kotlinc/bin", sep="\n", file=path)


if __name__ == "__main__":
    setup(Path(os.environ["RUNNER_TEMP"]))
    with Path(os.environ["GITHUB_OUTPUT"]).open("a") as output:
        print("node=" + TOOLS["node"], file=output)
