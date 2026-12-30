#!/usr/bin/env python3
"""Portable source/preview package. Runtime weights and credentials are never included."""
from pathlib import Path
import zipfile

root=Path(__file__).resolve().parents[1]
output=root.parent/'mxpilot-demo.zip'
with zipfile.ZipFile(output,'w',zipfile.ZIP_DEFLATED) as archive:
    for path in sorted(root.rglob('*')):
        relative=path.relative_to(root)
        if not path.is_file() or path.is_symlink():continue
        if relative.parts[0] in ['runtime','workspaces','.git','design','trials'] or any(p in relative.parts for p in ['__pycache__','.ipynb_checkpoints']) or path.suffix=='.pyc':continue
        archive.write(path,relative)
print(output,output.stat().st_size)
