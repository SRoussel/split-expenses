"""What has already gone to the phone app: summaries `finish` archived, and exports from the page."""

from datetime import datetime
from pathlib import Path

from .store import ME, desktop_file, read_json, rel, write_json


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
