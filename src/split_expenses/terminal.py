"""Terminal colors for the command-line tools.

Off when the output is piped, if NO_COLOR is set, or after no_color() (the --no-color flag).
"""

import os
import sys

_enabled = sys.stdout.isatty() and "NO_COLOR" not in os.environ
if _enabled and os.name == "nt":
    os.system("")  # enables ANSI escape handling in the Windows console

_CODES = {
    "bold": "1",
    "dim": "2",
    "red": "31",
    "green": "32",
    "yellow": "33",
    "blue": "34",
    "magenta": "35",
    "cyan": "36",
}


def no_color() -> None:
    global _enabled
    _enabled = False


def paint(text: object, *styles: str) -> str:
    if not _enabled:
        return str(text)
    return "\033[" + ";".join(_CODES[s] for s in styles) + "m" + str(text) + "\033[0m"
