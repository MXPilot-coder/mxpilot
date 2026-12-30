#!/usr/bin/env bash
set -euo pipefail

work=${1:?Usage: bash build.sh WORK_DIR}
mkdir -p "$work"
cd "$work"
work=$PWD
revision=3e626f202eeeabf6ee542f43f07e2e9b1f43068b
cmake=${MXPILOT_CMAKE:-cmake}
python=${MXPILOT_PYTHON:-python3}
export MACA_HOME=${MACA_HOME:-/opt/maca}
test "$(tr -d '[:space:]' < "$MACA_HOME/Version.txt")" = Version:3.3.0.15

if [[ ! -f frozen-source/CMakeLists.txt ]]; then
    git init -q frozen-source
    git -C frozen-source fetch --depth=1 https://github.com/MetaX-MACA/Mooncake.git "$revision"
    git -C frozen-source checkout --detach FETCH_HEAD
fi
if [[ -d frozen-source/.git ]]; then
    test "$(git -C frozen-source rev-parse HEAD)" = "$revision"
    git -C frozen-source submodule update --depth=1 --init extern/pybind11
fi

mkdir -p packages sysroot ylt
syslib="$work/sysroot/usr/lib/x86_64-linux-gnu"
if [[ ! -f $syslib/libunwind.so.8 || ! -f $syslib/libglog.so || ! -f $syslib/libjsoncpp.so ||
      ! -f $syslib/libyaml-cpp.so || ! -f $syslib/libgflags.so || ! -f $syslib/libnuma.so ]]; then
    (
        cd packages
        apt-get download libgflags-dev libgflags2.2 libgoogle-glog-dev libgoogle-glog0v6t64 \
            libjsoncpp-dev libjsoncpp25 libyaml-cpp-dev libyaml-cpp0.8 libnuma-dev libnuma1 libunwind-dev libunwind8
        for package in ./*.deb; do
            dpkg-deb -x "$package" ../sysroot
        done
    )
fi
if [[ ! -f ylt/CMakeLists.txt ]]; then
    curl --fail --show-error --silent --location --retry 2 --max-time 180 \
        https://codeload.github.com/alibaba/yalantinglibs/tar.gz/7801bc9ad9021781f15217552214e325a1cf7373 \
        -o ylt.tar.gz
    printf '%s  %s\n' 2a4b93c256c09fa84e1507bf4d5b33571ee47a4e2c65316ca255680ad3cdfc1e ylt.tar.gz | sha256sum -c -
    tar -xzf ylt.tar.gz --strip-components=1 -C ylt
fi

export LIBRARY_PATH="$syslib:$MACA_HOME/lib:$MACA_HOME/lib64${LIBRARY_PATH:+:$LIBRARY_PATH}"
export LD_LIBRARY_PATH="$LIBRARY_PATH${LD_LIBRARY_PATH:+:$LD_LIBRARY_PATH}"
export CPATH="$work/sysroot/usr/include${CPATH:+:$CPATH}"
glog_version=$(sed -n 's/^Version: //p' "$syslib/pkgconfig/libglog.pc")
test "$glog_version" = 0.6.0

"$cmake" -S frozen-source -B build -DCMAKE_BUILD_TYPE=Release -DENABLE_DEBUG_SYMBOLS=OFF \
    -DCMAKE_PREFIX_PATH="$work/sysroot/usr" -DCMAKE_INCLUDE_PATH="$work/sysroot/usr/include" \
    -DCMAKE_LIBRARY_PATH="$syslib" -DFETCHCONTENT_SOURCE_DIR_YALANTINGLIBS="$work/ylt" \
    -DJSONCPP_INCLUDE_DIR="$work/sysroot/usr/include/jsoncpp" -DJSONCPP_LIBRARY="$syslib/libjsoncpp.so" \
    -Dglog_DIR="$syslib/cmake/glog" -DPC_GLOG_VERSION="$glog_version" \
    -DPython3_EXECUTABLE="$(command -v "$python")" -DUSE_MACA=ON -DUSE_TCP=ON -DUSE_HTTP=OFF \
    -DWITH_STORE=OFF -DWITH_STORE_RUST=OFF -DBUILD_UNIT_TESTS=OFF -DBUILD_EXAMPLES=OFF -DBUILD_BENCHMARK=OFF
"$cmake" --build build --target engine --parallel 2
