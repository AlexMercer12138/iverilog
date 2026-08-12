#!/usr/bin/env bash

set -euo pipefail

mode=${1:-}
case "$mode" in
  debug|release) ;;
  *)
    echo "usage: $0 {debug|release}" >&2
    exit 2
    ;;
esac

script_dir=$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)
repo_root=$(cd "$script_dir/.." && pwd)
build_dir="$repo_root/build/wasm-$mode"
runtime_dir="$repo_root/wasm/package/dist/runtime"
verified_revision=$(node "$repo_root/wasm/verify-source.mjs")
export IVL_WASM_GIT_COMMIT="$verified_revision"

mkdir -p "$build_dir" "$runtime_dir"

(
  cd "$repo_root"
  autoconf --force
)

(
  cd "$build_dir"
  STRIP=emstrip emconfigure ../../configure \
    --enable-wasm \
    --host=wasm32-unknown-emscripten \
    --build="$(sh ../../config.guess)"
  IVL_WASM_VERSION_OUTPUT="$build_dir/version_tag.h" \
    bash "$repo_root/wasm/generate-source.sh"
  emmake make wasm-runtime WASM_MODE="$mode"
)

install -m 0644 "$build_dir/ivlpp/ivlpp.mjs" "$runtime_dir/ivlpp.mjs"
install -m 0644 "$build_dir/ivlpp/ivlpp.wasm" "$runtime_dir/ivlpp.wasm"
install -m 0644 "$build_dir/ivl.mjs" "$runtime_dir/ivl.mjs"
install -m 0644 "$build_dir/ivl.wasm" "$runtime_dir/ivl.wasm"
install -m 0644 "$build_dir/vvp/vvp.mjs" "$runtime_dir/vvp.mjs"
install -m 0644 "$build_dir/vvp/vvp.wasm" "$runtime_dir/vvp.wasm"
