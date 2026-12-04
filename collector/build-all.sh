#!/usr/bin/env bash
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
OUT_DIR="${1:-$ROOT/dist}"
BIN_DIR="$OUT_DIR/bin"
mkdir -p "$BIN_DIR"

echo "Building standalone wzrank v1.0.0 binaries into $BIN_DIR ..."
cd "$ROOT/collector"

build_target() {
  local goos="$1"
  local goarch="$2"
  local filename="$3"
  local ldflags="-s -w ${4:-}"
  CGO_ENABLED=0 GOOS="$goos" GOARCH="$goarch" go build -buildvcs=false -trimpath -ldflags="$ldflags" -o "$BIN_DIR/$filename" .
  chmod 755 "$BIN_DIR/$filename"
}

build_target darwin  amd64 wzrank-darwin-amd64
build_target darwin  arm64 wzrank-darwin-arm64
build_target linux   amd64 wzrank-linux-amd64
build_target linux   arm64 wzrank-linux-arm64
build_target windows amd64 wzrank-windows-amd64.exe
build_target windows arm64 wzrank-windows-arm64.exe
# A GUI-subsystem build executes the same upload directly without opening a console.
build_target windows amd64 wzrank-background-windows-amd64.exe "-H windowsgui"
build_target windows arm64 wzrank-background-windows-arm64.exe "-H windowsgui"

sha_of() {
  if command -v sha256sum >/dev/null 2>&1; then
    sha256sum "$1" | awk '{print $1}'
  else
    shasum -a 256 "$1" | awk '{print $1}'
  fi
}

SHA_DARWIN_AMD64=$(sha_of "$BIN_DIR/wzrank-darwin-amd64")
SHA_DARWIN_ARM64=$(sha_of "$BIN_DIR/wzrank-darwin-arm64")
SHA_LINUX_AMD64=$(sha_of "$BIN_DIR/wzrank-linux-amd64")
SHA_LINUX_ARM64=$(sha_of "$BIN_DIR/wzrank-linux-arm64")
SHA_WINDOWS_AMD64=$(sha_of "$BIN_DIR/wzrank-windows-amd64.exe")
SHA_WINDOWS_ARM64=$(sha_of "$BIN_DIR/wzrank-windows-arm64.exe")

sed \
  -e "s/__SHA_DARWIN_AMD64__/$SHA_DARWIN_AMD64/g" \
  -e "s/__SHA_DARWIN_ARM64__/$SHA_DARWIN_ARM64/g" \
  -e "s/__SHA_LINUX_AMD64__/$SHA_LINUX_AMD64/g" \
  -e "s/__SHA_LINUX_ARM64__/$SHA_LINUX_ARM64/g" \
  "$ROOT/public/install.sh" > "$OUT_DIR/install.sh"

sed \
  -e "/# __SHA_WINDOWS_AMD64__/s/[0-9a-f]\{64\}/$SHA_WINDOWS_AMD64/" \
  -e "/# __SHA_WINDOWS_ARM64__/s/[0-9a-f]\{64\}/$SHA_WINDOWS_ARM64/" \
  -e "/# __SHA_WINDOWS_BACKGROUND_AMD64__/s/[0-9a-f]\{64\}/$(sha_of "$BIN_DIR/wzrank-background-windows-amd64.exe")/" \
  -e "/# __SHA_WINDOWS_BACKGROUND_ARM64__/s/[0-9a-f]\{64\}/$(sha_of "$BIN_DIR/wzrank-background-windows-arm64.exe")/" \
  "$ROOT/public/install.ps1" > "$OUT_DIR/install.ps1"

chmod 644 "$OUT_DIR/install.sh" "$OUT_DIR/install.ps1"
echo "✓ Built all 8 standalone binaries and injected SHA-256 hashes into $OUT_DIR/install.sh & install.ps1"
ls -lh "$BIN_DIR"/wzrank-*
