#!/bin/sh
# Installs the `vigie` command: curl -fsSL https://raw.githubusercontent.com/adrien-chinour/vigie/main/install.sh | sh
# VIGIE_VERSION=v0.3.0 for a given release, VIGIE_BIN for another folder than ~/.local/bin.
set -eu

releases=${VIGIE_RELEASES:-https://github.com/adrien-chinour/vigie/releases}
bin=${VIGIE_BIN:-$HOME/.local/bin}

case $(uname -s) in
  Linux) os=linux ;;
  Darwin) os=darwin ;;
  *) echo "vigie: no build for $(uname -s). See $releases" >&2; exit 1 ;;
esac
case $(uname -m) in
  x86_64 | amd64) cpu=x64 ;;
  arm64 | aarch64) cpu=arm64 ;;
  *) echo "vigie: no build for $(uname -m). See $releases" >&2; exit 1 ;;
esac

file=vigie-$os-$cpu
if [ -n "${VIGIE_VERSION:-}" ]; then from=$releases/download/$VIGIE_VERSION; else from=$releases/latest/download; fi
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT

echo "vigie: downloading $file"
curl -fsSL "$from/$file" -o "$work/$file"
curl -fsSL "$from/SHA256SUMS" -o "$work/SHA256SUMS"
cd "$work"
grep " $file\$" SHA256SUMS >expected
if command -v sha256sum >/dev/null; then sha256sum -c expected >/dev/null; else shasum -a 256 -c expected >/dev/null; fi

mkdir -p "$bin"
chmod +x "$file"
mv "$file" "$bin/vigie"
echo "vigie: $("$bin/vigie" version) installed in $bin"
case ":$PATH:" in
  *":$bin:"*) ;;
  *) echo "vigie: add $bin to your PATH" ;;
esac
