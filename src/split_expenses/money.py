"""Reading amounts of money from files."""

from decimal import Decimal, InvalidOperation


def to_cents(text: object) -> int | None:
    """Whole cents from "$1,234.56", "-4.75" or "(12.00)" (negative), or None if it isn't an amount."""
    s = str(text).replace("$", "").replace(",", "").strip()
    neg = s.startswith("-") or (s.startswith("(") and s.endswith(")"))
    try:
        d = Decimal(s.strip("-()"))
    except InvalidOperation:
        return None
    if not d.is_finite():
        return None
    return int((d * 100).to_integral_value()) * (-1 if neg else 1)
