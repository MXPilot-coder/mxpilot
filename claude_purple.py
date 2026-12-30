#!/usr/bin/env python3
"""Start the original Claude Code with the MetaX Purple native theme."""
import os
from pathlib import Path
import shutil
import sys

from scripts.claude_theme import apply


def main():
    if os.environ.get("CLAUDE_CONFIG_DIR"):
        raise SystemExit("Custom CLAUDE_CONFIG_DIR detected. Install the theme there and select it with /theme.")
    if not shutil.which("claude"):
        raise SystemExit("Claude Code is not installed. You can still open docs/purple-claude.html offline.")
    apply(Path.home(), activate=True)
    environment = dict(os.environ)
    if sys.stdout.isatty():
        environment.pop("NO_COLOR", None)
        environment.update(FORCE_COLOR="3", COLORTERM="truecolor")
    os.execvpe("claude", ["claude", *sys.argv[1:]], environment)


if __name__ == "__main__":
    main()
