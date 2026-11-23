"""Sending straight to the phone app, with a desktop key from `npm run desktop-key`.

The key is in desktop-data/app.json and stays here: the page never sees it.
"""

import json
import re
import urllib.error
import urllib.request
from datetime import datetime
from typing import TypeGuard

from . import balances
from .budgets import read_budgets
from .exports import summary_for
from .sent_log import note_sent
from .store import DESKTOP, ID_RE, ME, desktop_file, read_json
from .transactions import load


def send_budgets(root):
    """Send the budgets to the app on their own, between statement uploads."""
    cfg = app_config(root)
    if not cfg:
        raise ValueError("no desktop key yet: run `npm run desktop-key` in web/ first")
    app_call(cfg, "POST", "/api/desktop/budgets", {"budgets": read_budgets(root)})
    return {"ok": True}


APP_TIMEOUT = 20


def safe_app_url(url: object) -> TypeGuard[str]:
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
