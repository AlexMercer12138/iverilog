#!/usr/bin/env bash

set -euo pipefail

script_dir=$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)
repo_root=$(cd "$script_dir/.." && pwd)
template="$repo_root/wasm/package/SOURCE.md.in"
destination=${IVL_WASM_SOURCE_OUTPUT:-$repo_root/wasm/package/dist/SOURCE.md}
repository_url=https://github.com/AlexMercer12138/iverilog
revision=${IVL_WASM_GIT_COMMIT:-}
if [[ -z "$revision" ]]; then
  revision=$(git -C "$repo_root" rev-parse HEAD)
fi
if [[ ! "$revision" =~ ^[0-9a-f]{40}$ ]]; then
  echo "error: Git revision must be a 40-character lowercase hexadecimal hash" >&2
  exit 2
fi
temporary="$destination.tmp"
version_destination=${IVL_WASM_VERSION_OUTPUT:-}
version_temporary=${version_destination:+$version_destination.tmp}

mkdir -p "$(dirname "$destination")"
trap 'rm -f "$temporary" ${version_temporary:+"$version_temporary"}' EXIT
sed \
  -e "s|@REPOSITORY_URL@|$repository_url|g" \
  -e "s|@GIT_COMMIT@|$revision|g" \
  "$template" > "$temporary"
install -m 0644 "$temporary" "$destination"

if [[ -n "$version_destination" ]]; then
  mkdir -p "$(dirname "$version_destination")"
  printf '#define VERSION_TAG "%s"\n' "$revision" > "$version_temporary"
  install -m 0644 "$version_temporary" "$version_destination"
fi
