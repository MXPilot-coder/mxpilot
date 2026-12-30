#!/usr/bin/env bash
set -euo pipefail

work=${1:?Usage: bash install.sh NEW_LMCACHE_DIR VLLM_PYTHON}
python=${2:?Provide the Python interpreter from the vLLM-MetaX environment}
export MACA_HOME=${MACA_HOME:-/opt/maca} MACA_PATH=${MACA_PATH:-/opt/maca}
test "$(tr -d '[:space:]' < "$MACA_HOME/Version.txt")" = Version:3.3.0.15
"$python" -c 'import sys, torch; assert sys.version_info[:2] == (3, 10) and torch.__version__ == "2.8.0+metax3.3.0.2"'

mkdir "$work"
version=0.3.9+maca3.3.0.204
wheel="lmcache-$version-cp310-cp310-linux_x86_64.whl"
curl --fail --silent --show-error --location --retry 2 --connect-timeout 15 --max-time 180 \
    "https://repos.metax-tech.com/r/maca-pypi/packages/lmcache/$version/$wheel" -o "$work/$wheel"
printf '%s  %s\n' c7e7b08b039322859dfc19dd333f30ebdb1549f82fc58a7e43f6c1145a233fed "$work/$wheel" | sha256sum -c -
"$python" -m zipfile -e "$work/$wheel" "$work/wheel"
"$python" -m pip --isolated install --disable-pip-version-check --no-deps --target "$work/deps" \
    aiofile==3.9.0 aiofiles==24.1.0 async-timeout==5.0.1 caio==0.9.25 redis==6.4.0 sortedcontainers==2.4.0
