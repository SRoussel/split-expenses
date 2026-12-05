"""Exporting a summary for the phone app.

The same split_summary.json that `split-ledger finish` writes (totals per month and
category, nothing else), made from what the page shows, refilings included.
"""

import json
import os
import re
from pathlib import Path

from . import balances
from .budgets import budgets_to_send
from .sent_log import note_sent
from .summary import build_summary
from .transactions import load

MAX_SUMMARY_NAME = 200  # the web app's limit


def summary_for(root, body):
    """The summary for one person's transactions between two dates, from what this page shows."""
    if not isinstance(body, dict):
        raise ValueError("bad request")
    person, start, end = body.get("person"), body.get("start"), body.get("end")
    if not (balances.valid_date(start) and balances.valid_date(end)):
        raise ValueError("dates must look like 2026-01-31")
    if start > end:
        raise ValueError("the start date is after the end date")
    shared_from = body.get("shared_from")
    if shared_from is not None and not balances.valid_date(shared_from):
        raise ValueError("bad starting balance date")
    name = body.get("name")
    if name is not None:
        if not isinstance(name, str):
            raise ValueError("bad name")
        name = " ".join(name.split())[:MAX_SUMMARY_NAME] or None
    everything = load(root)["transactions"]
    if not any(t["person"] == person for t in everything):
        raise ValueError("unknown person")
    txns = [t for t in everything if t["person"] == person and start <= t["date"] <= end]
    summary = build_summary(txns, name, personal=body.get("personal", True) is not False, shared_from=shared_from)
    budgets = budgets_to_send(root)
    if budgets is not None:
        summary["budgets"] = budgets
    net_worth = clean_net_worth(body.get("net_worth"))
    if net_worth is not None:
        summary["net_worth"] = net_worth
    return person, summary


def clean_net_worth(note):
    """The page's net worth for the phone's Home: one total at a month's end, and the month before.

    {"month": "2026-10", "cents": ..., "previous_month": "2026-09" or None, "previous_cents": ... or None}.
    The page works it out from the accounts (Net worth's headline); only these numbers leave.
    """
    if note is None:
        return None
    if not isinstance(note, dict) or set(note) != {"month", "cents", "previous_month", "previous_cents"}:
        raise ValueError("bad net worth")

    def ok_month(m):
        return isinstance(m, str) and re.fullmatch(r"\d{4}-(0[1-9]|1[0-2])", m)

    def ok_cents(c):
        return isinstance(c, int) and not isinstance(c, bool) and abs(c) <= 10**13

    if not ok_month(note["month"]) or not ok_cents(note["cents"]):
        raise ValueError("bad net worth")
    if (note["previous_month"] is None) != (note["previous_cents"] is None):
        raise ValueError("bad net worth")
    if note["previous_month"] is not None and (
        not ok_month(note["previous_month"])
        or note["previous_month"] >= note["month"]
        or not ok_cents(note["previous_cents"])
    ):
        raise ValueError("bad net worth")
    return dict(note)


def export(root, body):
    """Make the summary as a file for the phone app to import, and note it was exported."""
    person, summary = summary_for(root, body)
    note_sent(root, person, summary, "file")
    filename = f"split_summary-{person}-{summary['start']}-to-{summary['end']}.json"
    saved = None
    if body.get("save") is True:  # the desktop app: no browser downloads, so save it here
        folder = downloads_dir()
        folder.mkdir(parents=True, exist_ok=True)
        path = folder / filename
        path.write_text(json.dumps(summary, indent=2) + "\n")
        saved = str(path)
    return {"summary": summary, "filename": filename, "saved": saved, "data": load(root)}


def downloads_dir():
    """Where the desktop app saves exports: SPLIT_DOWNLOADS, else Windows' Downloads when
    running under WSL (where the phone-transfer tools are), else ~/Downloads."""
    if os.environ.get("SPLIT_DOWNLOADS"):
        return Path(os.environ["SPLIT_DOWNLOADS"]).expanduser()
    users = Path("/mnt/c/Users")
    if users.is_dir():
        found = [
            d / "Downloads"
            for d in users.iterdir()
            if (d / "Downloads").is_dir() and d.name not in ("Public", "Default", "Default User", "All Users")
        ]
        if len(found) == 1:
            return found[0]
    return Path.home() / "Downloads"
