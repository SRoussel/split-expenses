"""split_summary.json: the only thing the web app's import accepts.

Totals per month and category, nothing else. Both `split-ledger summarize` and the
desktop page's export make it here, so they can't drift apart.
"""

from datetime import datetime

from .categories import INCOME


def build_summary(
    txns: list[dict], name: str | None = None, personal: bool = True, shared_from: str | None = None
) -> dict:
    """A split_summary.json (version 2) from transactions: {date, cents, category, kind, share?}.

    kind is "shared" or "personal"; share is a shared one's own split (the payer's share in
    percent), None for your usual split.

    shared_from: the day the app's starting balance starts. Shared expenses before it are
    already in that balance, so they stay out; personal spending still goes.
    """

    def months(rows: list[dict]) -> dict[str, dict[str, int]]:
        by: dict[str, dict[str, int]] = {}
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
    groups: dict[float, list[dict]] = {}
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
