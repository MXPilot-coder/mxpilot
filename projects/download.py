"""Download one MXPilot package from GitHub. Python 3.10+, standard library only."""
import argparse
from hashlib import sha256
from io import BytesIO
import json
from pathlib import Path
import re
from urllib.error import URLError
from urllib.request import Request, urlopen
from zipfile import ZipFile

ROOT = Path(__file__).resolve().parent


def get(url, limit):
    request = Request(url, headers={"Accept": "application/vnd.github.raw+json",
                                    "User-Agent": "MXPilot-package-download"})
    with urlopen(request, timeout=45) as response:
        content = response.read(limit + 1)
    if len(content) > limit:
        raise ValueError("Unexpected response size")
    return content


def main():
    catalog = json.loads((ROOT / "catalog.json").read_bytes())
    rows = {row["folder"]: row for row in catalog["projects"]}
    args = argparse.ArgumentParser(description=__doc__)
    args.add_argument("project", choices=sorted(rows), metavar="PROJECT",
                      help="Folder name from python3 projects/check.py --list")
    opts = args.parse_args()
    ref = catalog["download_commit"]
    if not re.fullmatch("[0-9a-f]{40}", ref) or not re.fullmatch("[a-z0-9-]+", opts.project):
        raise SystemExit("Invalid catalog entry")
    item = rows[opts.project]["project_zip"]
    name = opts.project + "-maca.zip"
    dest = Path(name)
    if dest.exists():
        raise SystemExit(f"Already exists: {name}. Use a new directory.")
    try:
        data = get(f"https://api.github.com/repos/MXPilot-coder/mxpilot/contents/{name}?ref={ref}",
                   item["size"])
    except (URLError, TimeoutError, ValueError) as err:
        print(f"Single file unavailable ({err}). Reading the pinned collection.")
        archive = get(f"https://codeload.github.com/MXPilot-coder/mxpilot/zip/{ref}", 16 << 20)
        with ZipFile(BytesIO(archive)) as z:
            member = z.getinfo(f"mxpilot-{ref}/{name}")
            if member.file_size != item["size"]:
                raise SystemExit("Archive entry size mismatch")
            data = z.read(member)
    if len(data) != item["size"] or sha256(data).hexdigest() != item["sha256"]:
        raise SystemExit("Package verification failed. No file written.")
    with dest.open("xb") as f:
        f.write(data)
    print(f"Verified {name}  SHA-256 {item['sha256']}")


if __name__ == "__main__":
    main()
