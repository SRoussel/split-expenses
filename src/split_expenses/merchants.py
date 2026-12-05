"""Merchant names: "TST* CAFE BLUEBELL 207-555-0100 ME 6462 1111" -> "Cafe Bluebell", and your renames."""

import re
from collections import Counter
from functools import partial
from pathlib import Path

from .store import MAX_NAME, desktop_file, read_json, write_json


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
    seen: Counter[str] = Counter()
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
