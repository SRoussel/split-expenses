"""Monthly budgets per category, for the household (desktop-data/budgets.json)."""

from .categories import SPENDING, current
from .store import desktop_file, read_json, write_json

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
