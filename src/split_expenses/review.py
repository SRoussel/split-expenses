"""Going through statements on the desktop page.

The same reading, suggestions, answers and saved progress as split-statements (it's its
functions doing the work), so the page and the terminal can each pick up where the other
left off. Statements are read from statements/ (statements/<name>/ for someone else's),
and parsed transactions are cached by file so only new or changed files are read.
"""

import argparse
import base64
import binascii
import contextlib
import io
import json
import os
import re
import threading
from pathlib import Path

from .people import valid_name

PARSE_VERSION = 1
_lock = threading.Lock()
_reading = threading.Lock()  # one read of the statements at a time: the first one fills the cache for the rest
STATEMENT_EXTS = (".pdf", ".csv", ".ofx", ".qfx")
MAX_FILE = 15_000_000
# (root, person) -> what each answer changed, newest last. Each step keeps a copy of the
# transaction files from before it, so only the last MAX_UNDO are kept. It's only in memory
# on purpose: after a restart the files may have changed in the terminal since, and putting
# old copies back would lose that.
_undo: dict[tuple[str, str], list[dict]] = {}
MAX_UNDO = 50


def _remember_undo(root, person, action):
    stack = _undo.setdefault((str(root), person), [])
    stack.append(action)
    del stack[:-MAX_UNDO]


def _ss():
    """split_statements needs pdfplumber, so it's only imported once statements are gone through."""
    from . import split_statements

    return split_statements


def people(root, me):
    """You, plus anyone with a statements/<name>/ folder."""
    folder = Path(root) / "statements"
    if not folder.is_dir():
        return [me]
    others = sorted(p.name.lower() for p in folder.iterdir() if p.is_dir() and valid_name(p.name))
    return [me, *[p for p in others if p != me]]


def places(root, person, me):
    """(statements folder, output files, state file), where split-statements keeps them."""
    root = Path(root)
    if person == me:
        folder, base = root / "statements", root
    elif valid_name(person):
        folder, base = root / "statements" / person.lower(), root / "data" / person.lower()
    else:
        raise ValueError("whose statements?")
    paths = {"split": base / "split_transactions.csv", "personal": base / "personal_transactions.csv"}
    return folder, paths, base / ".split_state.json"


def read_statements(root, folder, cache_path):
    """[(file name, transactions)] for each statement in `folder`, and the files that couldn't be read."""
    with _reading:
        return _read_statements(root, folder, cache_path)


def _read_statements(root, folder, cache_path):
    ss = _ss()
    try:
        cache = json.loads(cache_path.read_text())
        if cache.get("version") != PARSE_VERSION:
            cache = {}
    except (OSError, ValueError):
        cache = {}
    known = cache.get("files", {})
    files = (
        sorted(p for p in folder.iterdir() if p.is_file() and (p.suffix.lower() == ".pdf" or ss.is_export(p)))
        if folder.is_dir()
        else []
    )
    out, problems, fresh = [], [], {}
    for path in files:
        key = str(path.relative_to(root))
        stamp = f"{path.stat().st_mtime_ns}:{path.stat().st_size}"
        hit = known.get(key)
        if not hit or hit.get("stamp") != stamp:
            try:
                txns = ss.parse_pdf(path) if path.suffix.lower() == ".pdf" else ss.read_export(path)[0]
            except Exception as e:  # a corrupt file or an unknown layout: say so, and try again next time
                problems.append({"file": path.name, "reason": str(e) or type(e).__name__})
                continue
            hit = {"stamp": stamp, "txns": txns}
        fresh[key] = hit
        out.append((path.name, hit["txns"]))
    # Keep other folders' entries: one cache serves everyone's statements.
    here = folder.relative_to(root)
    others = {k: v for k, v in known.items() if Path(k).parent != here}
    new = {"version": PARSE_VERSION, "files": {**others, **fresh}}
    if new != cache:
        ss.write_atomic(cache_path, json.dumps(new))
    return out, problems


def _state(ss, state_path):
    try:
        return ss.load_state(state_path)
    except SystemExit as e:  # load_state stops the terminal tool; here it's an error to show
        raise ValueError(str(e)) from None


def _pending(root, person, me, cache_path):
    ss = _ss()
    folder, paths, state_path = places(root, person, me)
    state = _state(ss, state_path)
    done = set(state["done"])
    files, problems = read_statements(Path(root), folder, cache_path)
    items = [(ss.txn_key(src, t), src, t) for src, txns in files for t in txns]
    left = [i for i in items if i[0] not in done]
    return ss, paths, state_path, state, files, problems, left


def _resolved(g, rules):
    """A group's direction, with a remembered answer for an unclear one."""
    if g["direction"] == "unknown":
        return rules.get("dir:" + g["vendor_key"]) or "unknown"
    return g["direction"]


def pending(root, person, me, cache_path):
    """What's left to go through, grouped by merchant like the terminal, each with a suggestion."""
    ss, paths, _, state, files, problems, left = _pending(root, person, me, cache_path)
    rules = state["vendor_rules"]
    groups = []
    for g in ss.group_pending(left):
        direction = _resolved(g, rules)
        hint = None
        if direction == "exclude":
            hint = {"choice": "exclude", "reason": "remembered", "remembered": True}
        elif direction in ("out", "in"):
            rule_key = g["vendor_key"] if direction == "out" else "in:" + g["vendor_key"]
            remembered = rules.get(rule_key)
            if remembered and remembered != "self":  # an old "self" with no category: ask
                hint = {"choice": remembered, "reason": "remembered", "remembered": True}
            else:
                found = ss.suggest(g["vendor_key"], direction, rules)
                if found:
                    hint = {"choice": found[0], "reason": found[1], "remembered": False}
        amounts = sorted(float(t["amount"]) for _, _, t in g["items"])
        typical = amounts[len(amounts) // 2]
        groups.append(
            {
                "key": f"{g['direction']}|{g['vendor_key']}",
                # A remembered "exclude" for an unclear one can still be answered either way.
                "direction": "unknown" if direction == "exclude" else direction,
                "vendor": g["items"][0][2]["vendor"],
                "hint": hint,
                "items": [
                    {
                        "id": k,
                        "date": t["date"],
                        "amount": t["amount"],
                        "vendor": t["vendor"],
                        "file": src,
                        "big": len(g["items"]) >= 3
                        and float(t["amount"]) >= 100
                        and float(t["amount"]) > 2.5 * typical,
                    }
                    for k, src, t in g["items"]
                ],
            }
        )
    return {
        "person": person,
        "people": people(root, me),
        "files": len(files),
        "problems": problems,
        "groups": groups,
        "categories": ss.CATEGORIES,
        "undo": bool(_undo.get((str(root), person))),
        # Answered since the last finish: what finishing would summarize and file away.
        "unfinished": sum(len(ss.read_rows(f)) for f in paths.values()),
    }


def _check(ss, choice, direction):
    """The choice, if it's a valid answer for money going `direction`; which way it says the money went."""
    cats = set(ss.CATEGORIES)
    if choice == "exclude":
        return "exclude"
    if choice == "income" and direction in ("in", "unknown"):
        return "in"
    if isinstance(choice, dict) and direction in ("out", "unknown"):
        if set(choice) in ({"self"}, {"split"}) and next(iter(choice.values())) in cats:
            return "out"
    if isinstance(choice, dict) and direction in ("in", "unknown"):
        if set(choice) == {"return", "shared"} and choice["return"] in cats and isinstance(choice["shared"], bool):
            return "in"
    raise ValueError("that answer doesn't fit this money")


def _write(ss, paths, picked, choice, keys, recorded):
    """Write each of `picked` where `choice` says, adding its id to `keys`. Returns how many were skipped
    as already in the files under another id (a renamed PDF, a parser fix): those aren't added twice."""
    ids_done, looks = recorded
    skipped = 0
    for k, _, t in picked:
        if choice != "exclude" and k not in ids_done and (t["date"], t["amount"], t["vendor"]) in looks:
            skipped += 1
        else:
            ss.apply_choice(choice, t, k, paths, {n: 0 for n in ("split", "personal", "income", "returns", "excluded")})
        keys.append(k)
    return skipped


def accept_remembered(root, person, me, cache_path):
    """Apply every remembered answer at once, as the terminal does without asking. A merchant
    with a line that's bigger than usual is left to look at. One undo takes it all back."""
    with _lock:
        ss, paths, state_path, state, _, _, left = _pending(root, person, me, cache_path)
        by_id = {k: (k, src, t) for k, src, t in left}
        todo = [
            g
            for g in pending(root, person, me, cache_path)["groups"]
            if g["hint"] and g["hint"]["remembered"] and not any(it["big"] for it in g["items"])
        ]
        if not todo:
            raise ValueError("nothing remembered to accept")
        n = sum(len(g["items"]) for g in todo)
        action = {"files": ss.snapshot(paths), "rules": {}, "keys": [], "vendor": f"{n} remembered answers"}
        recorded = ss.recorded_index(paths)
        skipped = sum(
            _write(ss, paths, [by_id[it["id"]] for it in g["items"]], g["hint"]["choice"], action["keys"], recorded)
            for g in todo
        )
        state["done"] = sorted(set(state["done"]) | set(action["keys"]))
        ss.save_state(state_path, state)
        _remember_undo(root, person, action)
    return {**pending(root, person, me, cache_path), "skipped": skipped, "accepted": n}


def answer(root, person, me, cache_path, body):
    """Answer some of one merchant's transactions: written where split-statements writes them,
    marked done, and remembered for the merchant unless it's this time only."""
    ids, choice, once = body.get("ids"), body.get("choice"), bool(body.get("once"))
    if not isinstance(ids, list) or not ids or not all(isinstance(i, str) for i in ids):
        raise ValueError("which transactions?")
    with _lock:
        ss, paths, state_path, state, _, _, left = _pending(root, person, me, cache_path)
        rules = state["vendor_rules"]
        by_id = {k: (k, src, t) for k, src, t in left}
        if any(i not in by_id for i in ids):
            raise ValueError("some of those are already done; reload to see what's left")
        picked = [by_id[i] for i in ids]
        groups = ss.group_pending(picked)
        if len(groups) != 1:
            raise ValueError("answer one merchant at a time")
        g = groups[0]
        direction = _resolved(g, rules)
        asked = direction in ("unknown", "exclude")  # which way the money went is part of the answer
        went = _check(ss, choice, "unknown" if asked else direction)

        action = {"files": ss.snapshot(paths), "rules": {}, "keys": [], "vendor": g["items"][0][2]["vendor"]}
        skipped = _write(ss, paths, picked, choice, action["keys"], ss.recorded_index(paths))
        state["done"] = sorted(set(state["done"]) | set(action["keys"]))

        def remember(key, value):
            action["rules"].setdefault(key, rules.get(key))
            rules[key] = value

        if not once:
            if asked:
                remember("dir:" + g["vendor_key"], went)
            side = went if asked else direction
            if side in ("out", "in"):
                remember(g["vendor_key"] if side == "out" else "in:" + g["vendor_key"], choice)
        ss.save_state(state_path, state)
        _remember_undo(root, person, action)
    return {**pending(root, person, me, cache_path), "skipped": skipped}


def undo(root, person, me, cache_path):
    """Take back the last answer given on this page."""
    with _lock:
        stack = _undo.get((str(root), person))
        if not stack:
            raise ValueError("nothing to undo")
        ss = _ss()
        _, _, state_path = places(root, person, me)
        action = stack.pop()
        ss.restore(action["files"])
        state = _state(ss, state_path)
        for key, old in action["rules"].items():
            if old is None:
                state["vendor_rules"].pop(key, None)
            else:
                state["vendor_rules"][key] = old
        state["done"] = sorted(set(state["done"]) - set(action["keys"]))
        ss.save_state(state_path, state)
    return {**pending(root, person, me, cache_path), "undone": action["vendor"]}


def finish(root, person, me, cache_path):
    """What `split-ledger finish` does: summarize this batch for the phone app, then move it
    into archive/<date>/. Returns where the summary went, and what it printed."""
    from . import split_ledger

    places(root, person, me)  # checks the name
    args = argparse.Namespace(person=None if person == me else person, no_personal=False, name=None, root=str(root))
    out = io.StringIO()
    with _lock:
        try:
            with contextlib.redirect_stdout(out):
                split_ledger.cmd_finish(args, None)
        except SystemExit as e:  # its errors stop the terminal tool; here they're a message
            raise ValueError(str(e)) from None
        _undo.pop((str(root), person), None)  # the answers have moved: undo can't take them back now
    text = out.getvalue()
    summary = next(
        (ln.split(": ", 1)[1] for ln in text.splitlines() if ln.startswith("Import this file in the app: ")), None
    )
    return {
        **pending(root, person, me, cache_path),
        "finished": os.path.relpath(summary, root) if summary else None,
        "output": text,
    }


def to_go(root, me, cache_path):
    """How many transactions are left to go through, everyone's statements together."""
    n = 0
    for person in people(root, me):
        try:
            n += len(_pending(root, person, me, cache_path)[-1])
        except ValueError:  # a damaged state file: the screen says so when it's opened
            pass
    return n


def add_file(root, person, me, cache_path, body):
    """Save a statement dropped on the page into statements/ (statements/<name>/ for someone else's).

    Never overwrites: a file already there with the same contents, under any name, is left
    alone (it would be gone through twice), and a different file with the same name gets -2.
    """
    name, data = body.get("name"), body.get("data")
    if not isinstance(name, str) or not isinstance(data, str):
        raise ValueError("which file?")
    name = name.replace("\\", "/").rsplit("/", 1)[-1].strip()
    stem, ext = os.path.splitext(name)
    if ext.lower() not in STATEMENT_EXTS:
        raise ValueError(f"{name}: only statement PDFs, and CSV, OFX or QFX downloads")
    if not stem or name.startswith(".") or len(name) > 120 or not re.fullmatch(r"[\w .()&+,'-]+", name):
        raise ValueError(f"{name}: rename it to letters, numbers, spaces and - first")
    try:
        raw = base64.b64decode(data, validate=True)
    except (binascii.Error, ValueError):
        raise ValueError(f"{name} didn't arrive whole; try again") from None
    if not raw or len(raw) > MAX_FILE:
        raise ValueError(f"{name} is empty or too big for a statement")
    if ext.lower() == ".pdf" and not raw.startswith(b"%PDF"):
        raise ValueError(f"{name} isn't a PDF")
    folder, _, _ = places(root, person, me)
    with _lock:
        folder.mkdir(parents=True, exist_ok=True)
        for other in folder.iterdir():
            if other.is_file() and other.stat().st_size == len(raw) and other.read_bytes() == raw:
                return {**pending(root, person, me, cache_path), "same": other.name}
        dest, n = folder / name, 2
        while dest.exists():
            dest, n = folder / f"{stem}-{n}{ext}", n + 1
        part = folder / f".{dest.name}.part"
        part.write_bytes(raw)
        os.replace(part, dest)
    return {**pending(root, person, me, cache_path), "added": dest.name}
