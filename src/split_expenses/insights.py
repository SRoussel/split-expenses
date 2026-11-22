"""split-insights: every transaction on this computer, in a local analytics page.

Reads the transaction CSVs that split-statements writes (the current batch, each
person's data/<name>/ batch, and everything in archive/) and serves them, with the
desktop page, on http://127.0.0.1. Nothing leaves this computer.

Changes you make on the page (merchant names, categories, shared or personal) are
kept in desktop-data/, the page's own folder, and go into the summaries it exports
for the phone app. The scripts' files aren't touched, except vendor rules when you
ask for one ("always file it like this"), which go where split-statements keeps them.

Usage:
    uv run split-insights                 # opens the page in your browser
    uv run split-insights --port 8800 --no-open
"""

import argparse
import csv
import hashlib
import json
import os
import re
import shutil
import subprocess
import sys
import urllib.error
import urllib.request
import webbrowser
from collections import Counter
from datetime import datetime
from decimal import Decimal, InvalidOperation
from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import parse_qs, urlsplit

try:
    from . import balances, review
    from .categories import INCOME, SPENDING, current
except ImportError:  # run as a plain script
    import balances
    import review
    from categories import INCOME, SPENDING, current

FILES = {"split_transactions.csv": "shared", "personal_transactions.csv": "personal"}
KINDS = ("shared", "personal")
DESKTOP = "desktop-data"  # the page's own files
ME = "me"  # whose statements the files at the top level (and directly in archive/) are
# The other person, for things typed in here before any of their statements are (their
# statements bring their name, from data/<name>/). Sent and exported as the other person.
PARTNER = "partner"

# The built page. `npm run build:desktop` in web/ writes it.
STATIC = Path(__file__).resolve().parents[2] / "web" / "dist-desktop"


# ---------------------------------------------------------------------------
# Reading the files
# ---------------------------------------------------------------------------


def find_batches(root):
    """Every folder holding transaction CSVs, with whose they are, newest first.

    Newest is by when the files were last written, so a batch you went through
    again wins over an older copy of the same statements.
    """
    root = Path(root)
    found = []

    def add(folder, person):
        files = [folder / name for name in FILES if (folder / name).is_file()]
        if files:
            found.append(
                {"dir": folder, "person": person, "files": files, "mtime": max(f.stat().st_mtime for f in files)}
            )

    add(root, ME)
    data = root / "data"
    if data.is_dir():
        for d in sorted(p for p in data.iterdir() if p.is_dir()):
            add(d, d.name)
    archive = root / "archive"
    if archive.is_dir():
        for d in sorted(p for p in archive.iterdir() if p.is_dir()):
            if any((d / name).is_file() for name in FILES):
                add(d, ME)
            else:  # archive/<person>/<date>/
                for sub in sorted(p for p in d.iterdir() if p.is_dir()):
                    add(sub, d.name)
    found.sort(key=lambda b: b["mtime"], reverse=True)
    return found


def to_cents(raw):
    try:
        d = Decimal(str(raw).replace("$", "").replace(",", "").strip())
    except InvalidOperation:
        return None
    return int((d * 100).to_integral_value())


def read_batch(batch):
    """Rows from one batch's CSVs. Bad rows are skipped and counted."""
    rows, skipped = [], 0
    allowed = set(SPENDING) | {INCOME}
    for path in batch["files"]:
        kind = FILES[path.name]
        with open(path, newline="") as f:
            for r in csv.DictReader(f):
                cents = to_cents(r.get("amount", ""))
                date = (r.get("date") or "").strip()
                try:
                    datetime.strptime(date, "%Y-%m-%d")
                except ValueError:
                    skipped += 1
                    continue
                if cents == 0:  # $0.00 lines, like interest that wasn't charged
                    continue
                if cents is None:
                    skipped += 1
                    continue
                cat = current((r.get("category") or "").strip().lower())
                if cat in ("", "uncategorized") or cat not in allowed:
                    cat = "other"
                rows.append(
                    {
                        "date": date,
                        "cents": cents,
                        "vendor": (r.get("vendor") or "").strip(),
                        "category": cat,
                        "kind": kind,
                    }
                )
    return rows, skipped


def load(root, edited=True):
    """All transactions, each counted once, plus a report on where they came from.

    The same statements can sit in more than one batch (an archived copy and a
    re-review, say). A transaction is matched on person, date, amount and vendor,
    and the newest batch that has it decides its category and whether it's shared.
    Repeats within one batch are real (two coffees on the same day) and all kept.
    """
    root = Path(root)
    claimed = set()
    out, sources = [], []
    for batch in find_batches(root):
        rows, skipped = read_batch(batch)
        person = batch["person"]
        keys = Counter()
        kept = 0
        for r in rows:
            key = (person, r["date"], r["cents"], r["vendor"])
            if key in claimed:
                continue
            keys[key] += 1
            n = keys[key]
            ident = hashlib.sha1(f"{person}|{r['date']}|{r['cents']}|{r['vendor']}|{n}".encode()).hexdigest()[:12]
            out.append({"id": ident, "person": person, "source": rel(batch["dir"], root), **r})
            kept += 1
        claimed.update(keys)
        sources.append(
            {
                "dir": rel(batch["dir"], root),
                "person": person,
                "rows": len(rows),
                "kept": kept,
                "skipped": skipped,
                "updated": datetime.fromtimestamp(batch["mtime"]).isoformat(timespec="seconds"),
            }
        )
    hand = [t for t in read_added(root).values() if t["person"] in {ME, PARTNER, *(b["person"] for b in sources)}]
    out += [{**t, "source": f"{DESKTOP}/added.json", "added": True} for t in hand]
    names = merchant_names([t["vendor"] for t in out])
    renamed = read_renames(root)
    edits = read_edits(root) if edited else {}
    for t in out:
        t["auto"] = names[t["vendor"]]  # the cleaned-up name, before your renames
        t["merchant"] = renamed.get(t["auto"], t["auto"])
        e = edits.get(t["id"])
        if e and (e["category"], e["kind"], e.get("share")) != (t["category"], t["kind"], None):
            t["original"] = {"category": t["category"], "kind": t["kind"]}
            t["category"], t["kind"] = e["category"], e["kind"]
            if e.get("share") is not None:
                t["share"] = e["share"]  # this one's own split: the payer's share, in percent
    out.sort(key=lambda t: (t["date"], t["id"]), reverse=True)
    return {
        "transactions": out,
        "sources": sources,
        "sent": sent(root),
        "categories": SPENDING,
        "income": INCOME,
        "me": ME,
        "budgets": read_budgets(root),
    }


# ---------------------------------------------------------------------------
# The page's own files, in desktop-data/
#
# merchant_names.json  {"Owl and Turtle Bookshop a": "Owl & Turtle Bookshop", ...}
#     Keyed by the cleaned-up name, so one rename covers every way the bank spells it.
#     Giving two merchants the same name merges them.
# edits.json           {"<transaction id>": {"category": "groceries", "kind": "shared"}, ...}
#     Your changes to how a transaction is filed. Only differences are kept.
# budgets.json         {"groceries": 80000, ...}: a monthly budget per category, in cents, for the household
# projection.json      the numbers typed into "Where this is heading" on Net worth
# added.json           {"<id>": {"date": ..., "cents": ..., "vendor": ..., "category": ..., "kind": ..., "person": ...}}
#     Transactions you typed in yourself: cash, or anything no statement will show.
# ---------------------------------------------------------------------------

MAX_NAME = 80
MAX_CHANGES = 5000


def desktop_file(root, name):
    return Path(root) / DESKTOP / name


def read_json(path):
    try:
        data = json.loads(path.read_text())
    except (OSError, ValueError):
        return {}
    return data if isinstance(data, dict) else {}


def write_json(path, data):
    path.parent.mkdir(parents=True, exist_ok=True)
    tmp = path.with_name(path.name + ".tmp")
    tmp.write_text(json.dumps(dict(sorted(data.items())), indent=2) + "\n")
    tmp.replace(path)


def read_renames(root):
    path = desktop_file(root, "merchant_names.json")
    old = Path(root) / ".merchant_names.json"  # where the first version kept them
    if not path.exists() and old.exists():
        path.parent.mkdir(parents=True, exist_ok=True)
        old.replace(path)
    return {k: v for k, v in read_json(path).items() if isinstance(k, str) and isinstance(v, str) and v.strip()}


def rename(root, names, to):
    """Show every merchant in `names` (cleaned-up names) as `to`. `to` None puts them back."""
    if not isinstance(names, list) or not names or not all(isinstance(n, str) and n for n in names):
        raise ValueError("names must be a list of merchant names")
    if to is not None:
        if not isinstance(to, str) or not to.strip():
            raise ValueError("the new name can't be empty")
        to = " ".join(to.split())
        if len(to) > MAX_NAME:
            raise ValueError(f"keep the name under {MAX_NAME} characters")
    renames = read_renames(root)
    for n in names:
        if to is None or to == n:
            renames.pop(n, None)
        else:
            renames[n] = to
    write_json(desktop_file(root, "merchant_names.json"), renames)
    return renames


def valid_filing(category, kind, share=None):
    """Checks a filing. `share` is a shared transaction's own split: the payer's share in
    percent (1 to 99, up to two decimals), or None for your usual split."""
    if kind not in KINDS:
        raise ValueError("kind must be shared or personal")
    if category not in SPENDING and category != INCOME:
        raise ValueError(f"unknown category: {category!r}")
    if category == INCOME and kind == "shared":
        raise ValueError("income can't be shared")
    if share is not None:
        if kind != "shared":
            raise ValueError("only shared transactions have a split")
        if isinstance(share, bool) or not isinstance(share, (int, float)) or not 1 <= share <= 99:
            raise ValueError("a split is a share from 1% to 99%")
        if round(share * 100) != share * 100:
            raise ValueError("a split has at most two decimals")


def clean_share(share):
    """5.0 -> 5, so the same split always reads and groups the same."""
    return None if share is None else (int(share) if float(share).is_integer() else round(float(share), 2))


def read_edits(root):
    out = {}
    for k, v in read_json(desktop_file(root, "edits.json")).items():
        if isinstance(v, dict):
            v = {**v, "category": current(v.get("category"))}
            try:
                valid_filing(v.get("category"), v.get("kind"), v.get("share"))
            except ValueError:
                continue
            out[k] = {"category": v["category"], "kind": v["kind"]}
            if v.get("share") is not None:
                out[k]["share"] = clean_share(v["share"])
    return out


def classify(root, changes):
    """File transactions differently: [{"id": ..., "category": ..., "kind": ..., "share": ...}, ...].

    Each change says how the transaction should end up; setting it back to what the
    CSV says removes the edit. `share` is optional: a shared transaction's own split.
    """
    if not isinstance(changes, list) or not changes or len(changes) > MAX_CHANGES:
        raise ValueError("changes must be a non-empty list")
    originals = {t["id"]: (t["category"], t["kind"]) for t in load(root, edited=False)["transactions"]}
    edits = read_edits(root)
    for c in changes:
        if not isinstance(c, dict) or c.get("id") not in originals:
            raise ValueError("unknown transaction")
        share = c.get("share")
        valid_filing(c.get("category"), c.get("kind"), share)
        if (c["category"], c["kind"]) == originals[c["id"]] and share is None:
            edits.pop(c["id"], None)
        else:
            edits[c["id"]] = {"category": c["category"], "kind": c["kind"]}
            if share is not None:
                edits[c["id"]]["share"] = clean_share(share)
    write_json(desktop_file(root, "edits.json"), edits)
    return edits


MAX_BUDGET = 10**10  # cents


def read_budgets(root):
    out = {}
    for k, v in read_json(desktop_file(root, "budgets.json")).items():
        k = current(k)
        if k in SPENDING and isinstance(v, int) and not isinstance(v, bool) and 0 < v <= MAX_BUDGET:
            out[k] = v
    return out


def budgets_to_send(root):
    """The budgets that go to the app with a summary, or None if none were ever set here.

    The desktop page is the one place budgets are set; the app takes whatever comes with
    a summary, so an empty set (every budget cleared) clears them there too.
    """
    return read_budgets(root) if desktop_file(root, "budgets.json").exists() else None


def send_budgets(root):
    """Send the budgets to the app on their own, between statement uploads."""
    cfg = app_config(root)
    if not cfg:
        raise ValueError("no desktop key yet: run `npm run desktop-key` in web/ first")
    app_call(cfg, "POST", "/api/desktop/budgets", {"budgets": read_budgets(root)})
    return {"ok": True}


def save_budgets(root, budgets):
    """Replace the monthly budgets: {category: cents}. A category left out has no budget."""
    if not isinstance(budgets, dict):
        raise ValueError("expected budgets by category")
    for k, v in budgets.items():
        if k not in SPENDING:
            raise ValueError(f"unknown category: {k!r}")
        if not isinstance(v, int) or isinstance(v, bool) or not 0 < v <= MAX_BUDGET:
            raise ValueError("a budget is a whole number of cents above zero")
    write_json(desktop_file(root, "budgets.json"), budgets)
    return budgets


def read_added(root):
    out = {}
    for k, v in read_json(desktop_file(root, "added.json")).items():
        try:
            out[k] = {"id": k, **clean_added(v)}
        except (ValueError, TypeError):
            continue
        if isinstance(v.get("series"), str) and re.fullmatch(r"[0-9a-f]{12}", v["series"]):
            out[k]["series"] = v["series"]
    return out


MAX_REPEAT = 120  # months


def months_later(date, n):
    """The same day n months on, or that month's last day when it's shorter (Jan 31 -> Feb 28)."""
    d = datetime.strptime(date, "%Y-%m-%d")
    y, m = divmod(d.month - 1 + n, 12)
    y, m = d.year + y, m + 1
    last = (datetime(y + m // 12, m % 12 + 1, 1) - datetime(y, m, 1)).days
    return f"{y:04d}-{m:02d}-{min(d.day, last):02d}"


def clean_added(t):
    """A typed-in transaction, checked: {date, cents, vendor, category, kind, person}."""
    if not isinstance(t, dict):
        raise ValueError("expected a transaction")
    date = t.get("date")
    try:
        datetime.strptime(date, "%Y-%m-%d")
    except (TypeError, ValueError):
        raise ValueError("pick a date") from None
    cents = t.get("cents")
    if not isinstance(cents, int) or isinstance(cents, bool) or cents == 0 or abs(cents) > 10**11:
        raise ValueError("the amount must be whole cents, and not zero")
    vendor = " ".join(str(t.get("vendor") or "").split())
    if not vendor or len(vendor) > MAX_NAME:
        raise ValueError(f"give it a name, under {MAX_NAME} characters")
    category = current(t.get("category"))
    valid_filing(category, t.get("kind"))
    person = t.get("person")
    if not isinstance(person, str) or not re.fullmatch(r"[a-z0-9_-]{1,40}", person):
        raise ValueError("whose is it?")
    return {"date": date, "cents": cents, "vendor": vendor, "category": category, "kind": t["kind"], "person": person}


def change_added(root, body):
    """Add, change or delete a typed-in transaction: {"op": "add"|"edit"|"delete", "id"?, ...fields}."""
    if not isinstance(body, dict):
        raise ValueError("expected a change")
    added = {k: {f: v for f, v in t.items() if f != "id"} for k, t in read_added(root).items()}
    people = {ME, PARTNER, *(b["person"] for b in find_batches(root))}
    op = body.get("op")
    if op == "add":
        t = clean_added(body)
        if t["person"] not in people:
            raise ValueError("whose is it?")
        months = body.get("months", 1)
        if not isinstance(months, int) or isinstance(months, bool) or not 1 <= months <= MAX_REPEAT:
            raise ValueError(f"repeat for 1 to {MAX_REPEAT} months")
        # Repeats share a series, so they can be deleted together.
        series = {"series": os.urandom(6).hex()} if months > 1 else {}
        for n in range(months):
            added["hand-" + os.urandom(6).hex()] = {**t, "date": months_later(t["date"], n), **series}
    elif op in ("edit", "delete"):
        ident = body.get("id")
        if ident not in added:
            raise ValueError("no such transaction")
        if op == "delete":
            series = added[ident].get("series") if body.get("series") else None
            gone = [k for k, t in added.items() if k == ident or (series and t.get("series") == series)]
            edits = read_edits(root)
            for k in gone:
                del added[k]
                edits.pop(k, None)
            write_json(desktop_file(root, "edits.json"), edits)
        else:
            t = clean_added(body)
            if t["person"] not in people:
                raise ValueError("whose is it?")
            added[ident] = {**t, **({"series": added[ident]["series"]} if "series" in added[ident] else {})}
            # The form sets the category, so an earlier refiling of this one no longer applies.
            edits = read_edits(root)
            if edits.pop(ident, None):
                write_json(desktop_file(root, "edits.json"), edits)
    else:
        raise ValueError("unknown change")
    write_json(desktop_file(root, "added.json"), added)
    return added


def remember(root, rules):
    """Teach split-statements: [{"vendor": raw vendor, "person": ..., "category": ..., "kind": ...}].

    Goes into that person's .split_state.json, the same rule the terminal review
    saves when you answer for a vendor, so their next statements are filed this way.
    """
    try:
        from .split_statements import load_state, save_state, vendor_match_key
    except ImportError:  # run as a plain script
        from split_statements import load_state, save_state, vendor_match_key

    if not isinstance(rules, list) or not rules or len(rules) > MAX_CHANGES:
        raise ValueError("rules must be a non-empty list")
    by_path = {}
    for r in rules:
        if not isinstance(r, dict) or not isinstance(r.get("vendor"), str) or not r["vendor"].strip():
            raise ValueError("each rule needs a vendor")
        valid_filing(r.get("category"), r.get("kind"))
        if r["category"] == INCOME:
            raise ValueError("rules are for spending; income is asked about separately")
        person = r.get("person")
        if person == ME:
            path = Path(root) / ".split_state.json"
        elif isinstance(person, str) and re.fullmatch(r"[a-z0-9_-]{1,40}", person):
            path = Path(root) / "data" / person / ".split_state.json"
        else:
            raise ValueError("unknown person")
        by_path.setdefault(path, {})[vendor_match_key(r["vendor"])] = {
            "split" if r["kind"] == "shared" else "self": r["category"]
        }
    for path, new in by_path.items():
        try:
            state = load_state(path)
        except SystemExit as e:  # it refuses to guess about a damaged file; so do we
            raise ValueError(str(e)) from None
        state["vendor_rules"].update(new)
        save_state(path, state)
    return sum(len(v) for v in by_path.values())


# ---------------------------------------------------------------------------
# Exporting a summary for the phone app
#
# The same split_summary.json that `split-ledger finish` writes (totals per month and
# category, nothing else), made from what this page shows, refilings included.
# ---------------------------------------------------------------------------

MAX_SUMMARY_NAME = 200  # the web app's limit


def sent(root):
    """What has already gone to the phone app, as far as this computer knows:
    summaries `finish` archived, and files exported from this page. Newest first."""
    root = Path(root)
    out = []
    archive = root / "archive"
    for path in sorted(archive.rglob("split_summary.json")) if archive.is_dir() else []:
        parts = path.relative_to(archive).parts
        d = read_json(path)
        if d.get("format") == "split-summary" and isinstance(d.get("start"), str) and isinstance(d.get("end"), str):
            person = ME if len(parts) == 2 else parts[0]
            out.append(
                {
                    "person": person,
                    "name": d.get("name", ""),
                    "start": d["start"],
                    "end": d["end"],
                    "from": rel(path.parent, root),
                }
            )
    for e in read_json(desktop_file(root, "exports.json")).get("exports", []):
        if isinstance(e, dict) and all(isinstance(e.get(k), str) for k in ("person", "name", "start", "end")):
            how = "sent to the app" if e.get("how") == "app" else "exported here"
            out.append({**{k: e[k] for k in ("person", "name", "start", "end")}, "from": how})
    return sorted(out, key=lambda e: e["end"], reverse=True)


def build_summary(txns, name=None, personal=True, shared_from=None):
    """A split_summary.json (version 2) from transactions, exactly as split-ledger writes it.

    shared_from: the day the app's starting balance starts. Shared expenses before it are
    already in that balance, so they stay out; personal spending still goes.
    """

    def months(rows):
        by = {}
        for t in rows:
            cats = by.setdefault(t["date"][:7], {})
            cats[t["category"]] = cats.get(t["category"], 0) + t["cents"]
        return {m: dict(sorted(c.items())) for m, c in sorted(by.items())}

    # Shared at your usual split goes in "shared"; shared at its own split, in one group per split.
    owed = [t for t in txns if t["kind"] == "shared" and (not shared_from or t["date"] >= shared_from)]
    shared = [t for t in owed if t.get("share") is None]
    mine = [t for t in txns if t["kind"] == "personal"] if personal else []
    if shared and sum(t["cents"] for t in shared) <= 0:
        shared = []  # returns only: nothing for the ledger
    groups = {}
    for t in owed:
        if t.get("share") is not None:
            groups.setdefault(t["share"], []).append(t)
    splits = [
        {"share_pct": pct, "count": len(rows), "total_cents": sum(t["cents"] for t in rows), "months": months(rows)}
        for pct, rows in sorted(groups.items())
        if sum(t["cents"] for t in rows) > 0
    ]
    in_splits = [t for pct, rows in groups.items() for t in rows if any(s["share_pct"] == pct for s in splits)]
    if not shared and not mine and not splits:
        raise ValueError("there's nothing to export in those dates")
    mine_months = months(mine)
    for m, cats in mine_months.items():
        if cats.get(INCOME, 0) < 0:
            raise ValueError(f"income in {m} adds up to less than zero; check how it's filed")

    dates = sorted(t["date"] for t in shared + mine + in_splits)
    start, end = dates[0], dates[-1]
    if not name:
        fmt = lambda d: datetime.strptime(d, "%Y-%m-%d").strftime("%m/%d/%y")  # noqa: E731
        name = f"Expenses {fmt(start)}-{fmt(end)}"
    summary = {"format": "split-summary", "version": 2, "name": name, "start": start, "end": end}
    if shared:
        summary["shared"] = {
            "count": len(shared),
            "total_cents": sum(t["cents"] for t in shared),
            "months": months(shared),
        }
    if mine:
        summary["personal"] = {"count": len(mine), "months": mine_months}
    if splits:
        summary["splits"] = splits  # share_pct: the share of whoever's statement it is (they paid)
    if shared_from and shared_from > start and (shared or splits):
        summary["shared_from"] = shared_from  # the shared parts start no earlier than this
    return summary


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


def note_sent(root, person, summary, how):
    """Remember what went to the phone app, so the next export starts after it."""
    path = desktop_file(root, "exports.json")
    log = [e for e in read_json(path).get("exports", []) if isinstance(e, dict)]
    log.append(
        {
            "person": person,
            "name": summary["name"],
            "start": summary["start"],
            "end": summary["end"],
            "how": how,
            "exported": datetime.now().isoformat(timespec="seconds"),
        }
    )
    write_json(path, {"exports": log})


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


# ---------------------------------------------------------------------------
# Sending straight to the app, with a desktop key from `npm run desktop-key`
# (desktop-data/app.json). The key stays here: the page never sees it.
# ---------------------------------------------------------------------------

APP_TIMEOUT = 20


def safe_app_url(url):
    """HTTPS only, so the key is never sent in the clear; plain HTTP just to this computer, for trying it out."""
    return isinstance(url, str) and bool(
        re.fullmatch(r"https://[^/\s]+/?", url) or re.fullmatch(r"http://(?:localhost|127\.0\.0\.1)(?::\d+)?/?", url)
    )


def app_config(root):
    cfg = read_json(desktop_file(root, "app.json"))
    url, key = cfg.get("url"), cfg.get("key")
    if safe_app_url(url) and isinstance(key, str) and re.fullmatch(r"split_[\w-]{43}", key):
        return {"url": url.rstrip("/"), "key": key}
    return None


class NoRedirects(urllib.request.HTTPRedirectHandler):
    """Never follow a redirect: urllib would send the key along to wherever it points."""

    def redirect_request(self, *_args, **_kwargs):
        return None


APP_OPENER = urllib.request.build_opener(NoRedirects)


def app_call(cfg, method, path, body=None):
    """One request to the app. Its error messages come back as ValueError, ready to show."""
    data = json.dumps(body).encode() if body is not None else None
    req = urllib.request.Request(cfg["url"] + path, data=data, method=method)
    req.add_header("Authorization", f"Bearer {cfg['key']}")
    req.add_header("User-Agent", "split-insights")
    if data is not None:
        req.add_header("Content-Type", "application/json")
    try:
        with APP_OPENER.open(req, timeout=APP_TIMEOUT) as res:
            return json.loads(res.read() or b"null")
    except urllib.error.HTTPError as e:
        try:
            message = json.loads(e.read()).get("error")
        except (ValueError, AttributeError):
            message = None
        if 300 <= e.code < 400:
            message = f"the app's address redirects elsewhere; check the address in {DESKTOP}/app.json"
        raise ValueError(message or f"the app said {e.code}") from None
    except (urllib.error.URLError, TimeoutError, OSError) as e:
        reason = getattr(e, "reason", e)
        raise ValueError(f"couldn't reach the app at {cfg['url']} ({reason})") from None


def app_status(root):
    """For the page: is a key set up, and if so, who's in the household and what's uploaded."""
    cfg = app_config(root)
    if not cfg:
        return {"connected": False}
    try:
        household = app_call(cfg, "GET", "/api/desktop/household")
    except ValueError as e:
        return {"connected": True, "url": cfg["url"], "error": str(e)}
    people = people_in_app(household)
    uploads = [
        {**u, "person": people.get(u.get("person_id"))}
        for u in household.get("uploads", [])
        if isinstance(u, dict) and people.get(u.get("person_id"))
    ]
    starts = household.get("balance_starts")
    return {
        "connected": True,
        "url": cfg["url"],
        "uploads": uploads,
        "balance_starts": starts if balances.valid_date(starts) else None,
    }


def people_in_app(household):
    """App user ids to the names this page uses: the key's owner is "me", the other is the partner.

    The partner's files live in data/<name>/; whatever that name is, it's the one other
    person, since the app holds exactly two.
    """
    me = household.get("me")
    out = {}
    for m in household.get("members", []):
        if isinstance(m, dict):
            out[m.get("user_id")] = ME if m.get("user_id") == me else "partner"
    return out


def send_to_app(root, body):
    """Send the summary to the app, first taking out the uploads it replaces (if asked)."""
    cfg = app_config(root)
    if not cfg:
        raise ValueError("no desktop key yet: run `npm run desktop-key` in web/ first")
    if not isinstance(body, dict):
        raise ValueError("bad request")
    replace = body.get("replace") or []
    if (
        not isinstance(replace, list)
        or len(replace) > 20
        or not all(isinstance(i, str) and re.fullmatch(ID_RE, i) for i in replace)
    ):
        raise ValueError("bad list of uploads to replace")
    household = app_call(cfg, "GET", "/api/desktop/household")
    # Shared expenses before the app's starting balance stay out: the app says when that is,
    # not the page, which may have loaded before it was set.
    starts = household.get("balance_starts")
    person, summary = summary_for(root, {**body, "shared_from": starts if balances.valid_date(starts) else None})

    members = {m["user_id"]: m for m in household.get("members", []) if isinstance(m, dict) and "user_id" in m}
    others = [i for i in members if i != household.get("me")]
    person_id = household.get("me") if person == ME else (others[0] if len(others) == 1 else None)
    if person_id not in members:
        raise ValueError("the app's household doesn't have that person yet")

    payload = {
        "name": summary["name"],
        "start": summary["start"],
        "end": summary["end"],
        "today": datetime.now().strftime("%Y-%m-%d"),
    }
    if "shared" in summary:
        payload["shared"] = {
            "total_cents": summary["shared"]["total_cents"],
            "months": summary["shared"]["months"],
            "payer_id": person_id,  # whoever's statement it is paid for these
            "payer_share_pct": members[person_id]["share_pct"],  # their usual share
        }
    if "personal" in summary:
        payload["personal"] = {"person_id": person_id, "months": summary["personal"]["months"]}
    if "splits" in summary:
        payload["splits"] = [
            {
                "payer_id": person_id,
                "payer_share_pct": g["share_pct"],
                "total_cents": g["total_cents"],
                "months": g["months"],
            }
            for g in summary["splits"]
        ]
    if "budgets" in summary:
        payload["budgets"] = summary["budgets"]
    if "net_worth" in summary:
        payload["net_worth"] = summary["net_worth"]

    for upload_id in replace:
        app_call(cfg, "POST", f"/api/desktop/uploads/{upload_id}/remove", {})
    try:
        app_call(cfg, "POST", "/api/desktop/import", payload)
    except ValueError as e:
        if replace:
            raise ValueError(f"the old upload was taken out, but sending the new one failed: {e}") from None
        raise
    note_sent(root, person, summary, "app")
    return {"summary": summary, "data": load(root), "app": app_status(root)}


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


# ---------------------------------------------------------------------------
# Net worth: your accounts, their balances, and what statements say (balances.py)
# ---------------------------------------------------------------------------


def review_cache(root):
    """Where the statements' parsed transactions are kept, so going through them doesn't read every PDF each time."""
    return desktop_file(root, "statement-transactions.json")


def latest_statements(root):
    """Each account's newest statement or download: the day it runs to, and its file.

    So you know where to pick up next time. Oldest first, which is what's most likely due.
    """
    root = Path(root)
    found, _ = balances.statement_balances(root, ME, desktop_file(root, "statement-balances.json"))
    names = {
        a["match"]: a["name"]
        for a in balances.read_accounts(desktop_file(root, "accounts.json"))["accounts"]
        if a.get("match")
    }
    newest = {}
    for f in found:
        key = (f["person"], f["ref"])
        if key not in newest or f["date"] > newest[key]["date"]:
            newest[key] = f
    out = [
        {
            "person": f["person"],
            "ref": f["ref"],
            "kind": f["kind"],
            "date": f["date"],
            "file": f["file"],
            "name": names.get(f["ref"]),
        }
        for f in newest.values()
    ]
    return sorted(out, key=lambda s: (s["date"], s["ref"]))


def worth(root):
    root = Path(root)
    people = sorted({t["person"] for t in load(root)["transactions"]} | {ME})
    data = balances.read_accounts(desktop_file(root, "accounts.json"))
    found, problems = balances.statement_balances(root, ME, desktop_file(root, "statement-balances.json"))
    # Only an account's latest holdings download says what it holds now; older ones are just balances.
    latest = {}
    for f in found:
        key = (f["ref"], f["person"])
        if f.get("lines") and (key not in latest or f["date"] >= latest[key]["date"]):
            latest[key] = f
    found = [
        f
        if "lines" not in f or latest.get((f["ref"], f["person"])) is f
        else {k: v for k, v in f.items() if k != "lines"}
        for f in found
    ]
    return {
        **data,
        "found": found,
        "problems": problems,
        "types": {k: {"group": g, "debt": d} for k, (g, d) in balances.TYPES.items()},
        "people": people,
        "me": ME,
        "projection": read_projection(root),
        "holdings": read_holdings(root, {a["id"] for a in data.get("accounts", [])}),
    }


def change_worth(root, body):
    people = sorted({t["person"] for t in load(root)["transactions"]} | {ME})
    balances.change_accounts(desktop_file(root, "accounts.json"), people, body)
    return worth(root)


# What the investment and retirement accounts hold (holdings.json), typed in, never looked up:
#   {"funds": [{"id": ..., "name": "Total US stock", "ticker": "VTI" or null, "us": 100, "intl": 0, "bonds": 0, "cash": 0,
#               "updated": "2026-11-12"}, ...],
#    "accounts": {"<account id>": {"date": "2026-11-01", "lines": [{"fund": "<fund id>", "cents": 1234500}]}},
#    "target": {"stocks": 80, "intl": 30} or null}
# A fund's mix is percentages of US stocks, international stocks, bonds and cash, adding up to 100;
# "updated" is when its mix last changed (target-date funds drift, so it's worth knowing).
# The target's "intl" is the share of the stocks that's international. A holdings download in
# balances/ lists an account's funds; those are matched to funds here by ticker (or name), and a
# download newer than what's typed for an account is used instead.

MIX = ("us", "intl", "bonds", "cash")
ID_RE = r"[\w-]{1,64}"
MAX_FUNDS = 100
MAX_LINES = balances.MAX_FUND_LINES


def _pct(v):
    return isinstance(v, (int, float)) and not isinstance(v, bool) and 0 <= v <= 100


def clean_fund(f, old, today):
    """One fund as saved: raises ValueError on anything off. Its "updated" is kept while its mix stays."""
    if not isinstance(f, dict) or not isinstance(f.get("id"), str) or not re.fullmatch(ID_RE, f["id"]):
        raise ValueError("bad fund")
    name = " ".join(f["name"].split())[:80] if isinstance(f.get("name"), str) else ""
    if not name:
        raise ValueError("each fund needs a name")
    if not all(_pct(f.get(k)) for k in MIX) or abs(sum(f[k] for k in MIX) - 100) > 0.01:
        raise ValueError(f"{name}: its mix has to add up to 100%")
    ticker = f.get("ticker")
    if ticker in ("", None):
        # Funds saved before tickers often have one in their name, like "Total US stock (VTI)".
        found = re.search(r"\(([A-Za-z0-9.-]{1,12})\)\s*$", name)
        ticker = found.group(1).upper() if found else None
    elif not isinstance(ticker, str) or not re.fullmatch(r"[A-Za-z0-9.-]{1,12}", ticker.strip()):
        raise ValueError(f"{name}: a ticker is letters and digits, like VTI")
    else:
        ticker = ticker.strip().upper()
    mix = {k: f[k] for k in MIX}
    prev = old.get(f["id"]) or {}
    same = bool(prev) and all(prev.get(k) == mix[k] for k in MIX)
    updated = (same and prev.get("updated")) or today
    return {"id": f["id"], "name": name, "ticker": ticker, **mix, "updated": updated}


def clean_account_holdings(h, fund_ids):
    """One account's holdings: raises ValueError on anything off."""
    if not isinstance(h, dict) or set(h) != {"date", "lines"} or not balances.valid_date(h["date"]):
        raise ValueError("bad holdings")
    lines = h["lines"]
    if not isinstance(lines, list) or len(lines) > MAX_LINES:
        raise ValueError("bad holdings")
    clean = []
    for line in lines:
        if not isinstance(line, dict) or set(line) != {"fund", "cents"} or line["fund"] not in fund_ids:
            raise ValueError("a holding names a fund that isn't in the list")
        c = line["cents"]
        if not isinstance(c, int) or isinstance(c, bool) or not 0 < c <= 10**13:
            raise ValueError("each holding needs an amount above zero")
        clean.append({"fund": line["fund"], "cents": c})
    return {"date": h["date"], "lines": clean}


def clean_holdings(body, account_ids, before=None, today=None, strict=True):
    """Check a whole holdings document. Strict (what the page sends) raises ValueError on anything
    off; otherwise (reading the file) anything off is left out, one fund or account at a time, so
    one bad row never empties the rest."""
    if not isinstance(body, dict) or (strict and not set(body) <= {"funds", "accounts", "target"}):
        raise ValueError("expected funds, accounts and a target")
    today = today or datetime.now().strftime("%Y-%m-%d")
    old = {f["id"]: f for f in (before or {}).get("funds", []) if isinstance(f, dict) and "id" in f}

    def each(items, clean):
        for item in items:
            try:
                yield clean(item)
            except (ValueError, TypeError, KeyError, AttributeError):
                if strict:
                    raise

    funds_in = body.get("funds", [])
    if not isinstance(funds_in, list) or (strict and len(funds_in) > MAX_FUNDS):
        raise ValueError("bad list of funds")
    funds, tickers = [], set()
    for f in each(funds_in[:MAX_FUNDS], lambda f: clean_fund(f, old, today)):
        dup = "id" if f["id"] in {g["id"] for g in funds} else "ticker" if f["ticker"] in tickers else None
        if dup and strict:
            raise ValueError(f"two funds with the same {dup}")
        if not dup:
            funds.append(f)
            if f["ticker"]:
                tickers.add(f["ticker"])
    fund_ids = {f["id"] for f in funds}

    accounts_in = body.get("accounts", {})
    if not isinstance(accounts_in, dict):
        raise ValueError("bad accounts")
    if strict and any(acct not in account_ids for acct in accounts_in):
        raise ValueError("unknown account")
    accounts = {}
    known = [(acct, h) for acct, h in accounts_in.items() if acct in account_ids]
    for acct, h in each(known, lambda item: (item[0], clean_account_holdings(item[1], fund_ids))):
        if h["lines"]:
            accounts[acct] = h

    target = body.get("target")
    if target is not None and (
        not isinstance(target, dict) or set(target) != {"stocks", "intl"} or not all(_pct(v) for v in target.values())
    ):
        if strict:
            raise ValueError("the target is two percentages")
        target = None
    if target is not None:
        target = {"stocks": target["stocks"], "intl": target["intl"]}
    return {"funds": funds, "accounts": accounts, "target": target}


def read_holdings(root, account_ids):
    """What's saved, less anything that no longer checks out (an account deleted since, say)."""
    data = read_json(desktop_file(root, "holdings.json"))
    try:
        return clean_holdings(data, account_ids, before=data, strict=False)
    except ValueError:
        return {"funds": [], "accounts": {}, "target": None}


def save_holdings(root, body):
    account_ids = {a["id"] for a in balances.read_accounts(desktop_file(root, "accounts.json")).get("accounts", [])}
    holdings = clean_holdings(body, account_ids, before=read_holdings(root, account_ids))
    write_json(desktop_file(root, "holdings.json"), holdings)
    return holdings


# The numbers typed into "Where this is heading", as typed: {"age": "38", "retireAge": "65", ...}.
# Anything left out uses the page's default, which comes from your accounts and transactions.
PROJECTION_KEYS = {
    "age",
    "retireAge",
    "endAge",
    "save",
    "spend",
    "other",
    "otherAge",
    "stockShare",
    "stockLater",
    "stockReturn",
    "stockSwing",
    "cashReturn",
    "tax",
    "pretax",
    "market",
    "historyCut",
}


def read_projection(root):
    data = read_json(desktop_file(root, "projection.json"))
    return {k: v for k, v in data.items() if k in PROJECTION_KEYS and isinstance(v, str) and len(v) <= 20}


def save_projection(root, body):
    """Replace the saved projection numbers with `body`, a {key: text} map."""
    if not isinstance(body, dict):
        raise ValueError("expected the projection's numbers")
    for k, v in body.items():
        if k not in PROJECTION_KEYS:
            raise ValueError(f"unknown setting: {k}")
        if not isinstance(v, str) or len(v) > 20:
            raise ValueError("each setting is a short piece of text")
    write_json(desktop_file(root, "projection.json"), body)
    return read_projection(root)


def rel(path, root):
    try:
        return str(path.relative_to(root)) or "."
    except ValueError:
        return str(path)


# ---------------------------------------------------------------------------
# Merchant names: "TST* CAFE BLUEBELL 207-555-0100 ME 6462 1111" -> "Cafe Bluebell"
# ---------------------------------------------------------------------------

PROCESSOR = re.compile(r"^(?:TST|SQ|SP|PY|PP|DD|IC|PAYPAL|GOOGLE|APPLE\.COM|SQU)\s?\*\s?|^SP\s+(?=\w)", re.I)
STATE = re.compile(r"\s+(?:[A-Z]{2})$")
CARD_TAIL = re.compile(r"(?:\s+\d{4}){1,2}$")  # card last-four and merchant code
SMALL_WORDS = {"and", "of", "the", "at", "on", "in", "for", "de"}
# First words of two-word cities: "NEW YORK", "SAN DIEGO", "FORT WORTH".
CITY_STARTS = {"new", "san", "los", "las", "st", "fort", "port", "east", "west", "north", "south", "santa", "el"}


def _base(vendor):
    v = re.sub(r"\s+", " ", vendor).strip()
    v = CARD_TAIL.sub("", v)
    v = re.sub(r"\s+DES:.*$", "", v)  # ACH: "CITY POWER DES:CITY POWER PMT ID:..." -> "CITY POWER"
    v = PROCESSOR.sub("", v)
    v = re.sub(r"\*\s?[A-Z0-9]*\d[A-Z0-9]*\b.*$", "", v, flags=re.I)  # "AMAZON MKTPL*AB1CD2E34 ..." -> "AMAZON MKTPL"
    v = re.sub(r"\s*\d{3}-\d{3,}(?:-\d+)?.*$", "", v)  # phone numbers and whatever follows
    v = re.sub(r"(?<=[A-Za-z])-?\d{6,}.*$", "", v)  # "TRANSIT-123456789012", "SKYLINE AIR0012345678901FORT"
    v = re.sub(r"\s+\d{2}/\d{2}\b.*$", "", v)  # "PHARMACY STOR 09/25 #000123456 PURCHASE ..."
    v = re.sub(r"\s+WWW\.\S*.*$", "", v, flags=re.I)
    v = re.sub(r"\s+#\s?\d+.*$", "", v)  # "FRESHWAY #8000 SPRINGFIELD ME"
    v = re.sub(r"\s+\d{3,}\b.*$", "", v)  # "QUICK STOP MART 5600 RIVERTON ME"
    v = re.sub(r"\s+(?:WWW\.)?\S+\.(?:COM|NET|ORG)\S*.*$", "", v, flags=re.I)
    return v.strip(" -*.,")


def _cities(vendors):
    """Words that come right before a state code, like 'SPRINGFIELD' in '... SPRINGFIELD ME'."""
    seen = Counter()
    for v in vendors:
        v = CARD_TAIL.sub("", re.sub(r"\s+", " ", v).strip())
        m = re.search(r"(\S+)\s+[A-Z]{2}$", v)
        if m and not any(c.isdigit() for c in m.group(1)):
            seen[m.group(1).lower()] += 1
    return {w for w, n in seen.items() if n >= 2}


def merchant_names(vendors):
    """A short, readable name per raw vendor string. Unclear cases keep more of the original."""
    cities = _cities(vendors)
    out = {}
    for vendor in set(vendors):
        v = _base(vendor)
        v = STATE.sub("", v)
        v = re.sub(r"\s+\S*[a-z][A-Z]{2}$", "", v)  # "South SpringfiME": city and state run together
        words = v.split()
        shouting = any(w.isupper() for w in words[:2])
        while (
            len(words) > 1
            and (
                words[-1].lower() in cities
                # An all-caps name followed by "Milltown": the city, written the way the card network sends it
                or (shouting and words[-1][:1].isupper() and words[-1][1:].islower() and len(words[-1]) > 2)
            )
        ):
            words.pop()
            if len(words) > 1 and words[-1].lower() in CITY_STARTS:
                words.pop()
        # "FAIRHAVEFAIRHAVEN": a cut-off name with the city glued on
        if len(words) > 1:
            last = words[-1].lower()
            city = next((c for c in cities if last.endswith(c) and len(last) > len(c) + 2), None)
            if city:
                rest = words[-1][: -len(city)]
                if city.startswith(rest.lower()):
                    words.pop()  # the cut-off part was the city too
                else:
                    words[-1] = rest
        while len(words) > 1 and re.fullmatch(r"[-+&/.,:]+", words[-1]):
            words.pop()  # "HILLTOP COFFEE CO. -"
        # "...SPRINGFSpringfield": a city glued onto a cut-off name
        if len(words) > 1:
            words[-1] = re.sub(r"(?<=[A-Z])(?=[A-Z][a-z]+$)\w*$", "", words[-1]) or words[-1]
        out[vendor] = title(" ".join(words)) if words else vendor
    return out


def title(s):
    if not s.isupper():
        return s
    words = s.lower().split()
    cap = partial(re.sub, r"[a-z][a-z']*", lambda m: m.group(0).capitalize())  # "wal-mart" -> "Wal-Mart"
    return " ".join(w if i and w in SMALL_WORDS else cap(w) for i, w in enumerate(words))


# ---------------------------------------------------------------------------
# The local server
# ---------------------------------------------------------------------------


class Handler(SimpleHTTPRequestHandler):
    root = Path(".")
    port = 0

    def addressed_here(self):
        """Only answer requests addressed to this machine by name, so a web page can't
        point its own domain at 127.0.0.1 and read the data (DNS rebinding)."""
        if self.headers.get("Host") in (f"127.0.0.1:{self.port}", f"localhost:{self.port}"):
            return True
        self.send_error(403)
        return False

    def send_json(self, status, payload):
        body = json.dumps(payload).encode()
        self.send_response(status)
        self.send_header("Content-Type", "application/json")
        self.send_header("Cache-Control", "no-store")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def do_GET(self):
        if not self.addressed_here():
            return
        # Another site can't read the answers, but it could make the browser ask, and
        # /api/app then calls the app with the key. Browsers mark those requests.
        if self.path.startswith("/api/") and self.headers.get("Sec-Fetch-Site") not in (None, "same-origin", "none"):
            self.send_error(403)
            return
        if self.path.split("?")[0] == "/api/data":
            self.send_json(200, load(self.root))
            return
        if self.path.split("?")[0] == "/api/app":
            self.send_json(200, app_status(self.root))
            return
        if self.path.split("?")[0] == "/api/worth":
            self.send_json(200, worth(self.root))
            return
        if self.path.split("?")[0] == "/api/statements":
            self.send_json(200, latest_statements(self.root))
            return
        if self.path.split("?")[0] == "/api/review/count":
            self.send_json(200, {"count": review.to_go(self.root, ME, review_cache(self.root))})
            return
        if self.path.split("?")[0] == "/api/review":
            person = parse_qs(urlsplit(self.path).query).get("person", [ME])[0]
            try:
                self.send_json(200, review.pending(self.root, person, ME, review_cache(self.root)))
            except ValueError as e:
                self.send_json(400, {"error": str(e)})
            return
        super().do_GET()

    def do_POST(self):
        if not self.addressed_here():
            return
        # Changes only from this page: other sites can't send JSON here without the
        # browser asking first, and they can't fake the Origin header.
        if self.headers.get("Origin") not in (f"http://127.0.0.1:{self.port}", f"http://localhost:{self.port}"):
            self.send_error(403)
            return
        if (self.headers.get("Content-Type") or "").split(";")[0] != "application/json":
            self.send_error(415)
            return
        routes = {
            "/api/merchants": lambda b: rename(self.root, b.get("names"), b.get("to")),
            "/api/classify": lambda b: classify(self.root, b.get("changes")),
            "/api/rules": lambda b: remember(self.root, b.get("rules")),
            "/api/export": lambda b: export(self.root, b),
            "/api/app/send": lambda b: send_to_app(self.root, b),
            "/api/worth": lambda b: change_worth(self.root, b),
            "/api/added": lambda b: change_added(self.root, b),
            "/api/projection": lambda b: save_projection(self.root, b),
            "/api/holdings": lambda b: save_holdings(self.root, b),
            "/api/budgets": lambda b: save_budgets(self.root, b.get("budgets")),
            "/api/app/budgets": lambda _b: send_budgets(self.root),
            "/api/review": lambda b: review.answer(self.root, b.get("person", ME), ME, review_cache(self.root), b),
            "/api/review/undo": lambda b: review.undo(self.root, b.get("person", ME), ME, review_cache(self.root)),
            "/api/review/remembered": lambda b: review.accept_remembered(
                self.root, b.get("person", ME), ME, review_cache(self.root)
            ),
            "/api/review/upload": lambda b: review.add_file(
                self.root, b.get("person", ME), ME, review_cache(self.root), b
            ),
            "/api/review/finish": lambda b: review.finish(self.root, b.get("person", ME), ME, review_cache(self.root)),
        }
        if self.path not in routes:
            self.send_error(404)
            return
        try:
            length = int(self.headers.get("Content-Length") or 0)
            if length > (21_000_000 if self.path == "/api/review/upload" else 1_000_000):
                raise ValueError("too big")
            body = json.loads(self.rfile.read(length))
            result = routes[self.path](body)
        except (ValueError, AttributeError) as e:
            self.send_json(400, {"error": str(e)})
            return
        self.send_json(
            200,
            result
            if self.path
            in (
                "/api/export",
                "/api/app/send",
                "/api/app/budgets",
                "/api/worth",
                "/api/projection",
                "/api/holdings",
                "/api/review",
                "/api/review/undo",
                "/api/review/finish",
                "/api/review/upload",
                "/api/review/remembered",
            )
            else load(self.root),
        )

    def end_headers(self):
        self.send_header("X-Content-Type-Options", "nosniff")
        self.send_header("Referrer-Policy", "no-referrer")
        super().end_headers()

    def log_message(self, *_args):
        pass


def in_wsl():
    try:
        return "microsoft" in Path("/proc/version").read_text().lower()
    except OSError:
        return False


def open_page(url, wsl=None, which=shutil.which, run=subprocess.Popen, browser=webbrowser.open):
    """Open the page in your usual browser. Under WSL that's the Windows one, not a Linux
    browser installed inside WSL (which is what Python would pick)."""
    explorer = which("explorer.exe") if (in_wsl() if wsl is None else wsl) else None
    if explorer:
        try:
            run([explorer, url], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
            return
        except OSError:
            pass
    browser(url)


def main(argv=None):
    p = argparse.ArgumentParser(prog="split-insights", description=__doc__.split("\n\n")[0])
    p.add_argument("--port", type=int, default=8765)
    p.add_argument("--no-open", action="store_true", help="don't open the browser")
    p.add_argument("--dir", default=".", help="the folder with your transaction files (default: here)")
    args = p.parse_args(argv)

    root = Path(args.dir).resolve()
    data = load(root)
    n = len(data["transactions"])
    if not n:
        sys.exit(f"No transactions in {root}. Run split-statements first.")
    print(f"{n} transactions from {len(data['sources'])} batch(es):")
    for s in data["sources"]:
        dupes = s["rows"] - s["kept"]
        extra = f", {dupes} already in newer files" if dupes else ""
        print(f"  {s['dir']:<40} {s['kept']:>5} kept{extra}")

    static = STATIC if STATIC.is_dir() else root / "web" / "dist-desktop"
    if not (static / "index.html").is_file():
        sys.exit("The page isn't built yet. Run:  cd web && npm run build:desktop")

    Handler.root, Handler.port = root, args.port
    server = ThreadingHTTPServer(("127.0.0.1", args.port), partial(Handler, directory=str(static)))
    url = f"http://127.0.0.1:{args.port}/"
    print(f"\nOpen {url}  (Ctrl+C to stop; reload the page to pick up new files)")
    if not args.no_open:
        open_page(url)
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        print()


if __name__ == "__main__":
    main()
