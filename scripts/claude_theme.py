#!/usr/bin/env python3
"""Install Claude Code's documented native color theme; preserve other settings."""
import argparse
import json
import os
from pathlib import Path
import tempfile

ROOT = Path(__file__).resolve().parents[1]
SLUG = "metax-purple"
SELECTION = "custom:" + SLUG


def read_object(path):
    if not path.exists():
        return {}
    value = json.loads(path.read_text(encoding="utf-8"))
    if not isinstance(value, dict):
        raise ValueError(f"Expected a JSON object: {path}")
    return value


def write_object(path, value):
    path.parent.mkdir(parents=True, exist_ok=True)
    fd, temporary = tempfile.mkstemp(prefix=".metax-theme-", dir=path.parent)
    try:
        with os.fdopen(fd, "w", encoding="utf-8") as handle:
            json.dump(value, handle, ensure_ascii=False, indent=2)
            handle.write("\n")
        os.chmod(temporary, 0o600)
        os.replace(temporary, path)
    finally:
        if os.path.exists(temporary):
            os.unlink(temporary)


def apply(home, activate=False):
    home = Path(home)
    source = read_object(ROOT/"themes"/(SLUG+".json"))
    directory = home/".claude"/"themes"
    destination = directory/(SLUG+".json")
    if destination.exists() and read_object(destination) != source:
        backup = directory/(SLUG+".previous.json.bak")
        if not backup.exists():
            write_object(backup, read_object(destination))
    write_object(destination, source)
    if activate:
        preferences = home/".claude/settings.json"
        data = read_object(preferences)
        recovery = home/".claude/mxpilot-theme-selection.json"
        if data.get("theme") != SELECTION:
            write_object(recovery, {"had_theme": "theme" in data, "previous_theme": data.get("theme")})
            data["theme"] = SELECTION
            write_object(preferences, data)
    return {"theme_file": str(destination), "theme": read_object(home/".claude/settings.json").get("theme"), "activated": activate}


def restore(home):
    home = Path(home)
    preferences = home/".claude/settings.json"
    recovery = home/".claude/mxpilot-theme-selection.json"
    if not recovery.exists():
        raise ValueError("No saved theme preference to restore")
    data = read_object(preferences)
    if data.get("theme") != SELECTION:
        raise ValueError("Theme selection has changed since installation; leaving it untouched")
    prior = read_object(recovery)
    if prior["had_theme"]:
        data["theme"] = prior["previous_theme"]
    else:
        data.pop("theme", None)
    write_object(preferences, data)
    recovery.unlink()
    return {"restored": True, "theme": data.get("theme")}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("action", choices=["install", "status", "restore"])
    parser.add_argument("--activate", action="store_true", help="Select the native theme in .claude/settings.json")
    parser.add_argument("--home", type=Path, default=Path.home(), help="User profile directory; defaults to current user")
    args = parser.parse_args()
    if os.environ.get("CLAUDE_CONFIG_DIR") and args.home == Path.home():
        parser.error("CLAUDE_CONFIG_DIR is set; use an explicit profile with --home or copy the theme to your configured themes directory and select it with /theme")
    try:
        if args.action == "install":
            output = apply(args.home, args.activate)
        elif args.action == "restore":
            output = restore(args.home)
        else:
            path = args.home/".claude/themes"/(SLUG+".json")
            output = {"theme_file": str(path), "installed": path.exists(), "theme": read_object(args.home/".claude/settings.json").get("theme")}
        print(json.dumps(output, ensure_ascii=False, indent=2))
    except (ValueError, OSError) as exc:
        parser.exit(1, str(exc)+"\n")


if __name__ == "__main__":
    main()
