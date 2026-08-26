#!/usr/bin/env bash
# Build the staticlib, compile abi_smoke.c against the public header, link the
# two together and run the result. Fails if the header and the Rust ABI disagree
# on any struct layout, or if any entry point misbehaves.
set -euo pipefail

here="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
workspace="$here/../.."
out="${TMPDIR:-/tmp}/easycolor-abi-smoke"
mkdir -p "$out"

echo "==> building easycolor-ffi staticlib"
cargo build --manifest-path "$workspace/Cargo.toml" -p easycolor-ffi --release

lib="$workspace/target/release/libeasycolor_ffi.a"
[ -f "$lib" ] || { echo "staticlib not found at $lib" >&2; exit 1; }

echo "==> compiling and linking the C smoke test"
cc -std=c11 -Wall -Wextra -Werror \
   -I "$here/../include" \
   "$here/abi_smoke.c" "$lib" \
   -lm -lpthread -ldl \
   -o "$out/abi_smoke"

echo "==> running"
"$out/abi_smoke"
