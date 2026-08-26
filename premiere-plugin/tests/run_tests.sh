#!/usr/bin/env bash
# Compile the SDK-free pixel marshalling against the real easycolor-ffi
# staticlib and run its tests. Needs no Adobe SDK.
set -euo pipefail

here="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
root="$here/../.."
out="${TMPDIR:-/tmp}/easycolor-premiere-tests"
mkdir -p "$out"

echo "==> building easycolor-ffi staticlib"
cargo build --manifest-path "$root/native/Cargo.toml" -p easycolor-ffi --release

lib="$root/native/target/release/libeasycolor_ffi.a"
[ -f "$lib" ] || { echo "staticlib not found at $lib" >&2; exit 1; }

echo "==> compiling the tests"
c++ -std=c++17 -Wall -Wextra -Werror \
    -I "$here/../src" \
    -I "$root/native/easycolor-ffi/include" \
    "$here/test_frame.cpp" "$here/../src/easycolor_frame.cpp" "$lib" \
    -lm -lpthread -ldl \
    -o "$out/test_frame"

echo "==> running"
"$out/test_frame"
