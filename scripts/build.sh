#!/bin/sh
# Build the bundled MCP server for all five Vicuna platforms into dist/*.gz.
# Usage: BUN=/path/to/bun ./scripts/build.sh
set -eu
cd "$(dirname "$0")/.."
BUN=${BUN:-bun}
"$BUN" scripts/gen-template.mjs
rm -rf dist && mkdir dist
for pair in linux-x86_64:bun-linux-x64 linux-aarch64:bun-linux-arm64 macos-aarch64:bun-darwin-arm64 macos-x86_64:bun-darwin-x64 windows-x86_64:bun-windows-x64; do
  plat=${pair%%:*}; target=${pair#*:}
  ext=""; [ "$plat" = windows-x86_64 ] && ext=".exe"
  name="remotion-mcp-$plat$ext"
  "$BUN" build --compile --minify --target="$target" server.mjs --outfile "dist/$name"
  gzip -9 -f "dist/$name"
  size=$(wc -c < "dist/$name.gz")
  echo "$name.gz: $((size / 1048576)) MiB"
  [ "$size" -le 67108864 ] || { echo "dist/$name.gz is over Vicuna's 64 MiB cap" >&2; exit 1; }
done
