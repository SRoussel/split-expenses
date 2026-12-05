"""The page in a window of its own, and a shortcut that opens it.

`split-insights --window` opens the page as an app window: Edge or Chrome with --app, so
no tabs or address bar. Under WSL that's the Windows browser, so the window needs nothing
from Linux's GUI libraries and an Ubuntu upgrade can't break it. The server stops once the
window has been closed: the page keeps /api/alive open, and Presence counts those.

`split-insights --install-shortcut` puts that in the Start menu (WSL) or the app menu (Linux).
"""

import os
import shutil
import subprocess
import sys
import threading
import time
import webbrowser
from pathlib import Path

NAME = "Split Insights"
DESCRIPTION = "Where the money goes, from your own statements"
ICONS = Path(__file__).resolve().parent / "icons"

# Browsers that open app windows, as WSL sees the Windows ones.
WINDOWS_BROWSERS = [
    "/mnt/c/Program Files (x86)/Microsoft/Edge/Application/msedge.exe",
    "/mnt/c/Program Files/Microsoft/Edge/Application/msedge.exe",
    "/mnt/c/Program Files/Google/Chrome/Application/chrome.exe",
]
MAC_BROWSERS = [
    "/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge",
    "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
]
LINUX_BROWSERS = ["microsoft-edge", "google-chrome", "chromium", "chromium-browser"]

# Runs a Linux program from Windows without a console window, as the Start menu's own
# shortcuts to Linux apps do. Plain wsl.exe works too, with a console window alongside.
WSLG = "C:\\Program Files\\WSL\\wslg.exe"
WSLG_HERE = "/mnt/c/Program Files/WSL/wslg.exe"

# Windows' own curl (there since Windows 10), to see the page the way the window will.
WINDOWS_CURL = "/mnt/c/Windows/System32/curl.exe"


def in_wsl():
    try:
        return "microsoft" in Path("/proc/version").read_text().lower()
    except OSError:
        return False


def open_page(url, wsl=None, which=shutil.which, run=subprocess.Popen, browser=webbrowser.open):
    """Open the page in your usual browser. Under WSL that's the Windows one, not a Linux
    browser installed inside WSL (which is what Python would pick). Returns the process
    that's opening it, if there is one."""
    explorer = which("explorer.exe") if (in_wsl() if wsl is None else wsl) else None
    if explorer:
        try:
            return run([explorer, url], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
        except OSError:
            pass
    browser(url)
    return None


def app_browser(wsl=None, which=shutil.which, exists=os.path.exists, platform=sys.platform):
    """A browser that opens app windows (--app), or None."""
    if in_wsl() if wsl is None else wsl:
        return next((b for b in WINDOWS_BROWSERS if exists(b)), None)
    if platform == "darwin":
        return next((b for b in MAC_BROWSERS if exists(b)), None)
    return next((p for p in map(which, LINUX_BROWSERS) if p), None)


def open_window(url, find=app_browser, run=subprocess.Popen, fallback=open_page):
    """Open the page in an app window, or in a tab of the usual browser if there's no
    browser here that does app windows. Returns the process that's opening it, if any:
    under WSL, exiting before it's done can stop the window from ever opening."""
    browser = find()
    if browser:
        try:
            return run(
                [browser, f"--app={url}", "--window-size=1440,900"],
                stdin=subprocess.DEVNULL,
                stdout=subprocess.DEVNULL,
                stderr=subprocess.DEVNULL,
                start_new_session=True,
            )
        except OSError:
            pass
    return fallback(url)


def wait_for_windows(url, run=subprocess.run, exists=os.path.exists, sleep=time.sleep, tries=40):
    """Under WSL, Windows can reach a new port only once WSL has noticed it's listening, a
    moment after it starts. A window opened before then says it can't connect, so wait
    until Windows can load the page (at most a few seconds; then open it anyway)."""
    if not exists(WINDOWS_CURL):
        return
    for _ in range(tries):
        try:
            done = run(
                [WINDOWS_CURL, "-s", "-o", "NUL", "--max-time", "2", url],
                stdout=subprocess.DEVNULL,
                stderr=subprocess.DEVNULL,
                cwd="/mnt/c",
            )
        except OSError:
            return
        if done.returncode == 0:
            return
        sleep(0.1)


def open_when_ready(url, wsl=None, wait=wait_for_windows, open_=open_window):
    """Open the window from a thread, so the server is already answering, and under WSL
    only once Windows can reach it."""

    def go():
        if in_wsl() if wsl is None else wsl:
            wait(url)
        open_(url)

    thread = threading.Thread(target=go, daemon=True)
    thread.start()
    return thread


class Presence:
    """How many pages are holding /api/alive open, so a window's server knows when the
    window has closed. Reloading the page drops the connection for a moment, so it's only
    gone after `after` seconds with none; before the first page, after `first` seconds
    (the browser can take a while to open)."""

    def __init__(self, clock=time.monotonic, first=60, after=15):
        self.clock, self.first, self.after = clock, first, after
        self.lock = threading.Lock()
        self.open = 0
        self.seen = False
        self.empty_since = clock()

    def join(self):
        with self.lock:
            self.open += 1
            self.seen = True

    def leave(self):
        with self.lock:
            self.open -= 1
            if not self.open:
                self.empty_since = self.clock()

    def gone(self):
        with self.lock:
            wait = self.after if self.seen else self.first
            return not self.open and self.clock() - self.empty_since > wait


def stop_when_closed(server, presence, every=1.0):
    """Shut the server down once no page has been open for a while."""

    def watch():
        while not presence.gone():
            time.sleep(every)
        server.shutdown()

    threading.Thread(target=watch, daemon=True).start()


def _ps(s):
    """A PowerShell string literal."""
    return "'" + str(s).replace("'", "''") + "'"


def start_menu_script(root, uv, distro, launcher, icon):
    """PowerShell that adds the Start menu shortcut, with the icon copied to Windows'
    own disk so it shows even before WSL has started."""
    args = f'-d {distro} --cd "{root}" -- {uv} run split-insights --window'
    return "; ".join(
        [
            f"$dir = Join-Path $env:LOCALAPPDATA {_ps(NAME)}",
            "New-Item -ItemType Directory -Force -Path $dir | Out-Null",
            "$icon = Join-Path $dir 'icon.ico'",
            f"Copy-Item -Force -LiteralPath {_ps(icon)} -Destination $icon",
            f"$lnk = Join-Path ([Environment]::GetFolderPath('Programs')) {_ps(NAME + '.lnk')}",
            "$s = (New-Object -ComObject WScript.Shell).CreateShortcut($lnk)",
            f"$s.TargetPath = {_ps(launcher)}",
            f"$s.Arguments = {_ps(args)}",
            "$s.IconLocation = $icon + ',0'",
            "$s.WorkingDirectory = $env:USERPROFILE",
            f"$s.Description = {_ps(DESCRIPTION)}",
            "$s.Save()",
            "$lnk",
        ]
    )


def desktop_entry(root, uv, icon):
    """A Linux app-menu entry."""
    return "\n".join(
        [
            "[Desktop Entry]",
            "Type=Application",
            f"Name={NAME}",
            f"Comment={DESCRIPTION}",
            f'Exec="{uv}" run split-insights --window',
            f"Path={root}",
            f"Icon={icon}",
            "Terminal=false",
            "Categories=Office;Finance;",
            "",
        ]
    )


def install_shortcut(root, wsl=None, which=shutil.which, run=subprocess.run, platform=sys.platform):
    """Add a shortcut that runs `split-insights --window` in `root`. Returns where it went."""
    uv = which("uv")
    if not uv:
        raise SystemExit("Couldn't find uv on PATH.")
    if in_wsl() if wsl is None else wsl:
        launcher = WSLG if os.path.exists(WSLG_HERE) else "wsl.exe"
        icon = run(["wslpath", "-w", str(ICONS / "icon.ico")], capture_output=True, text=True, check=True)
        script = start_menu_script(root, uv, os.environ.get("WSL_DISTRO_NAME", "Ubuntu"), launcher, icon.stdout.strip())
        made = run(
            ["powershell.exe", "-NoProfile", "-NonInteractive", "-Command", script],
            capture_output=True,
            text=True,
            check=True,
            cwd="/mnt/c",  # PowerShell complains when started in a WSL folder
        )
        return made.stdout.strip().splitlines()[-1]
    if platform == "darwin":
        raise SystemExit("No shortcut on macOS yet: run  uv run split-insights --window")
    path = Path.home() / ".local/share/applications/split-insights.desktop"
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(desktop_entry(root, uv, ICONS / "icon.png"))
    return str(path)
