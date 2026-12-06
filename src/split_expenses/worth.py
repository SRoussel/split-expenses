"""Net worth: your accounts, their balances, what statements say (balances.py), and holdings."""

import re
from datetime import datetime
from pathlib import Path

from . import balances
from .store import ID_RE, ME, desktop_file, read_json, write_json
from .transactions import load


def latest_statements(root):
    """Each account's newest statement or download: the day it runs to, and its file.

    So you know where to pick up next time. Oldest first, which is what's most likely due.
    `dates` is the day every statement for the account runs to, oldest first, for the
    Statements screen's month-by-month coverage.
    """
    root = Path(root)
    found, _ = balances.statement_balances(root, ME, desktop_file(root, "statement-balances.json"))
    names = {
        a["match"]: a["name"]
        for a in balances.read_accounts(desktop_file(root, "accounts.json"))["accounts"]
        if a.get("match")
    }
    newest: dict[tuple, dict] = {}
    dates: dict[tuple, set] = {}
    for f in found:
        key = (f["person"], f["ref"])
        dates.setdefault(key, set()).add(f["date"])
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
            "dates": sorted(dates[(f["person"], f["ref"])]),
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
    latest: dict[tuple, dict] = {}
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
    funds: list[dict] = []
    tickers: set[str] = set()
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
    "flex",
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
