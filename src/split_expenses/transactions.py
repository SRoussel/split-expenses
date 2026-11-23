"""Every transaction on this computer, for the desktop page.

Read from the CSVs split-statements writes (the current batch, each person's data/<name>/
batch, and everything in archive/), plus your changes to how they're filed and the ones
you typed in yourself.
"""

import csv
import hashlib
import os
import re
from collections import Counter
from datetime import datetime
from pathlib import Path

from .budgets import read_budgets
from .categories import INCOME, SPENDING, current
from .merchants import merchant_names, read_renames
from .money import to_cents
from .sent_log import sent
from .store import DESKTOP, MAX_NAME, ME, PARTNER, desktop_file, read_json, rel, write_json

FILES = {"split_transactions.csv": "shared", "personal_transactions.csv": "personal"}
KINDS = ("shared", "personal")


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
    claimed: set[tuple] = set()
    out, sources = [], []
    for batch in find_batches(root):
        rows, skipped = read_batch(batch)
        person = batch["person"]
        keys: Counter[tuple] = Counter()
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


MAX_CHANGES = 5000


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
        if not isinstance(date, str):
            raise ValueError
        datetime.strptime(date, "%Y-%m-%d")
    except ValueError:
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
            series_id = added[ident].get("series") if body.get("series") else None
            gone = [k for k, t in added.items() if k == ident or (series_id and t.get("series") == series_id)]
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
    from .split_statements import load_state, save_state, vendor_match_key

    if not isinstance(rules, list) or not rules or len(rules) > MAX_CHANGES:
        raise ValueError("rules must be a non-empty list")
    by_path: dict[Path, dict[str, object]] = {}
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
