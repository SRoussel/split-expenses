"""The desktop page's own files, in desktop-data/, and names the page's modules share.

merchant_names.json  {"Owl and Turtle Bookshop a": "Owl & Turtle Bookshop", ...}
    Keyed by the cleaned-up name, so one rename covers every way the bank spells it.
    Giving two merchants the same name merges them.
edits.json           {"<transaction id>": {"category": "groceries", "kind": "shared"}, ...}
    Your changes to how a transaction is filed. Only differences are kept.
budgets.json         {"groceries": 80000, ...}: a monthly budget per category, in cents, for the household
projection.json      the numbers typed into "Where this is heading" on Net worth
added.json           {"<id>": {"date": ..., "cents": ..., "vendor": ..., "category": ..., "kind": ..., "person": ...}}
    Transactions you typed in yourself: cash, or anything no statement will show.
"""

import json
from pathlib import Path

DESKTOP = "desktop-data"  # the page's own files
ME = "me"  # whose statements the files at the top level (and directly in archive/) are
# The other person, for things typed in here before any of their statements are (their
# statements bring their name, from data/<name>/). Sent and exported as the other person.
PARTNER = "partner"
MAX_NAME = 80


def desktop_file(root: str | Path, name: str) -> Path:
    return Path(root) / DESKTOP / name


def read_json(path: Path) -> dict:
    try:
        data = json.loads(path.read_text())
    except (OSError, ValueError):
        return {}
    return data if isinstance(data, dict) else {}


def write_json(path: Path, data: dict) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    tmp = path.with_name(path.name + ".tmp")
    tmp.write_text(json.dumps(dict(sorted(data.items())), indent=2) + "\n")
    tmp.replace(path)


def review_cache(root: str | Path) -> Path:
    """Where the statements' parsed transactions are kept, so going through them doesn't read every PDF each time."""
    return desktop_file(root, "statement-transactions.json")


ID_RE = r"[\w-]{1,64}"


def rel(path: Path, root: Path) -> str:
    try:
        return str(path.relative_to(root)) or "."
    except ValueError:
        return str(path)
