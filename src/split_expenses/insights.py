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
    uv run split-insights --window        # in a window of its own; stops when it's closed
    uv run split-insights --install-shortcut
    uv run split-insights --port 8800 --no-open
"""

import argparse
import errno
import json
import sys
import time
from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import parse_qs, urlsplit

from . import review
from .budgets import save_budgets
from .exports import export
from .merchants import rename
from .phone_app import app_status, send_budgets, send_to_app
from .store import ME, review_cache
from .transactions import change_added, classify, load, remember
from .window import Presence, install_shortcut, open_page, open_when_ready, open_window, stop_when_closed
from .worth import change_worth, latest_statements, save_holdings, save_projection, worth

# The built page. `npm run build:desktop` in web/ writes it.
STATIC = Path(__file__).resolve().parents[2] / "web" / "dist-desktop"


def _person(body):
    return body.get("person", ME)


def _then_data(change):
    """A change that answers with everything, as /api/data would, so the page redraws from it."""

    def route(root, body):
        change(root, body)
        return load(root)

    return route


# GET /api/...: (root, query) -> the answer. A ValueError is a 400.
GET_ROUTES = {
    "/api/data": lambda root, _q: load(root),
    "/api/app": lambda root, _q: app_status(root),
    "/api/worth": lambda root, _q: worth(root),
    "/api/statements": lambda root, _q: latest_statements(root),
    "/api/review/count": lambda root, _q: {"count": review.to_go(root, ME, review_cache(root))},
    "/api/review": lambda root, q: review.pending(root, q.get("person", [ME])[0], ME, review_cache(root)),
}

# POST /api/...: (root, JSON body) -> the answer. A ValueError is a 400.
POST_ROUTES = {
    "/api/merchants": _then_data(lambda root, b: rename(root, b.get("names"), b.get("to"))),
    "/api/classify": _then_data(lambda root, b: classify(root, b.get("changes"))),
    "/api/rules": _then_data(lambda root, b: remember(root, b.get("rules"))),
    "/api/added": _then_data(change_added),
    "/api/budgets": _then_data(lambda root, b: save_budgets(root, b.get("budgets"))),
    "/api/export": export,
    "/api/app/send": send_to_app,
    "/api/app/budgets": lambda root, _b: send_budgets(root),
    "/api/worth": change_worth,
    "/api/projection": save_projection,
    "/api/holdings": save_holdings,
    "/api/review": lambda root, b: review.answer(root, _person(b), ME, review_cache(root), b),
    "/api/review/undo": lambda root, b: review.undo(root, _person(b), ME, review_cache(root)),
    "/api/review/remembered": lambda root, b: review.accept_remembered(root, _person(b), ME, review_cache(root)),
    "/api/review/upload": lambda root, b: review.add_file(root, _person(b), ME, review_cache(root), b),
    "/api/review/finish": lambda root, b: review.finish(root, _person(b), ME, review_cache(root)),
}
MAX_BODY = 1_000_000
MAX_UPLOAD = 21_000_000  # a statement file, base64-encoded (review.MAX_FILE)


class Handler(SimpleHTTPRequestHandler):
    root = Path(".")
    port = 0
    presence = Presence()
    ping = 5.0  # seconds between keep-alives on /api/alive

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
        url = urlsplit(self.path)
        # Another site can't read the answers, but it could make the browser ask, and
        # /api/app then calls the app with the key. Browsers mark those requests.
        if url.path.startswith("/api/") and self.headers.get("Sec-Fetch-Site") not in (None, "same-origin", "none"):
            self.send_error(403)
            return
        if url.path == "/api/alive":
            self.stay_connected()
            return
        route = GET_ROUTES.get(url.path)
        if not route:
            super().do_GET()
            return
        try:
            self.send_json(200, route(self.root, parse_qs(url.query)))
        except ValueError as e:
            self.send_json(400, {"error": str(e)})

    def stay_connected(self):
        """/api/alive: held open by the page (an EventSource) for as long as it's open, so
        `--window` knows when its window has closed. A write fails once the page is gone."""
        self.send_response(200)
        self.send_header("Content-Type", "text/event-stream")
        self.send_header("Cache-Control", "no-store")
        self.end_headers()
        self.presence.join()
        try:
            while True:
                self.wfile.write(b": here\n\n")
                self.wfile.flush()
                time.sleep(self.ping)
        except OSError:
            pass
        finally:
            self.presence.leave()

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
        route = POST_ROUTES.get(self.path)
        if not route:
            self.send_error(404)
            return
        try:
            length = int(self.headers.get("Content-Length") or 0)
            if length > (MAX_UPLOAD if self.path == "/api/review/upload" else MAX_BODY):
                raise ValueError("too big")
            result = route(self.root, json.loads(self.rfile.read(length)))
        except (ValueError, AttributeError) as e:
            self.send_json(400, {"error": str(e)})
            return
        self.send_json(200, result)

    def end_headers(self):
        self.send_header("X-Content-Type-Options", "nosniff")
        self.send_header("Referrer-Policy", "no-referrer")
        super().end_headers()

    def log_message(self, *_args):
        pass


def main(argv=None):
    p = argparse.ArgumentParser(prog="split-insights", description=__doc__.split("\n\n")[0])
    p.add_argument("--port", type=int, default=8765)
    p.add_argument("--no-open", action="store_true", help="don't open the browser")
    p.add_argument(
        "--window", action="store_true", help="open the page in a window of its own, and stop when it closes"
    )
    p.add_argument(
        "--install-shortcut",
        action="store_true",
        help="add --window to the Start menu (under WSL) or the app menu, then stop",
    )
    p.add_argument("--dir", default=".", help="the folder with your transaction files (default: here)")
    args = p.parse_args(argv)

    root = Path(args.dir).resolve()
    if args.install_shortcut:
        print(f"Added {install_shortcut(root)}")
        return
    url = f"http://127.0.0.1:{args.port}/"
    try:
        server = ThreadingHTTPServer(("127.0.0.1", args.port), Handler)
    except OSError as e:
        if args.window and e.errno == errno.EADDRINUSE:
            # Most likely split-insights already, from another window or a terminal.
            print(f"Port {args.port} is already in use; opening a window on it.")
            opening = open_window(url)
            # Stay until the browser has it: from the Start menu, WSL ends whatever this
            # started once this exits, which can be before the window is asked for.
            if opening:
                opening.wait()
            return
        raise
    with server:
        serve(server, root, args, url)


def serve(server, root, args, url):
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
    server.RequestHandlerClass = partial(Handler, directory=str(static))
    if args.window:
        print(f"\nOpening {url} in a window (it stops when the window closes; Ctrl+C stops it now)")
        stop_when_closed(server, Handler.presence)
        open_when_ready(url)
    else:
        print(f"\nOpen {url}  (Ctrl+C to stop; reload the page to pick up new files)")
        if not args.no_open:
            open_page(url)
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        print()


if __name__ == "__main__":
    main()
