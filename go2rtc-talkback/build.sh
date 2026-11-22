#!/usr/bin/env bash
# Build go2rtc-talkback: upstream go2rtc v1.9.15 + the HomeKit two-way audio patch.
#
# Needs: git, Go (>= the version in go2rtc's go.mod), a C compiler and libfdk-aac
# (headers + library). On Debian/Ubuntu: enable the non-free component and run
#   apt install git golang build-essential libfdk-aac-dev
# Custom fdk-aac prefix (e.g. a static build in /opt/fdk):
#   CGO_CFLAGS="-I/opt/fdk/include" CGO_LDFLAGS="-L/opt/fdk/lib" ./build.sh
#
# Output: ./out/go2rtc-talkback and ./out/wavpush (test client)
set -euo pipefail
HERE="$(cd "$(dirname "$0")" && pwd)"
TAG="${GO2RTC_TAG:-v1.9.15}"
WORK="${WORK:-$HERE/build}"
OUT="$HERE/out"

rm -rf "$WORK"
git clone --quiet --depth 1 --branch "$TAG" https://github.com/AlexxIT/go2rtc.git "$WORK"
cd "$WORK"
git apply "$HERE/go2rtc-v1.9.15-homekit-talkback.patch"
export CGO_ENABLED=1
mkdir -p "$OUT"
go build -trimpath -ldflags "-s -w" -o "$OUT/go2rtc-talkback" .
go build -trimpath -ldflags "-s -w" -o "$OUT/wavpush" ./cmd/wavpush
go test ./pkg/fdkeld/
"$OUT/go2rtc-talkback" -version
echo "OK: $OUT/go2rtc-talkback"
