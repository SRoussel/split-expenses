"""Keeping each person's files apart when one computer handles both of you."""

import re
import sys
from pathlib import Path

NAME_RE = re.compile(r"[A-Za-z0-9_-]{1,40}")


def valid_name(name: object) -> bool:
    """A name that's safe as a folder name: statements/<name>/, data/<name>/."""
    return isinstance(name, str) and bool(NAME_RE.fullmatch(name))


def person_dir(name: str) -> Path:
    """data/<name>/ holds one person's review state, transaction files and summary."""
    if not valid_name(name):
        sys.exit("--person must be a short name: letters, numbers, - or _.")
    return Path("data") / name.lower()
