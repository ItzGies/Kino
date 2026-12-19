#!/bin/sh
# Packs dist/kn-kino-d@<version>.tgz: the daemon (ytd.js + kino.js), the fetcher (kinofetch.py), the jpeg-js decoder
# (tools/vendor_jpeg.sh, if missing), ytdec, after the tests; then the MGU Store's packer.
# Usage: MGU_STORE=<a clone of the MGU Store> ./build.sh [path/to/ytdec]   (default ../ytdec/build/target/ytdec)
# Needs Node 18+, python3, ffmpeg and ffprobe (the tests play a generated movie through the real fetcher).
set -eu
here=$(cd "$(dirname "$0")" && pwd)
ytdec=${1:-$here/../ytdec/build/target/ytdec}
: "${MGU_STORE:?set MGU_STORE to a clone of github.com/robertnisipeanu/mgu-store (its deploy/hu packs the tool kit)}"
py=${PYTHON:-python3}
file "$ytdec" | grep -q 'ELF 64-bit.*x86-64' || { echo "build.sh: $ytdec is not an x86-64 ELF (cd ../ytdec && make target)" >&2; exit 1; }
SOURCE_DATE_EPOCH=${SOURCE_DATE_EPOCH:-$(git -C "$here" log -1 --format=%ct 2>/dev/null || echo 0)}
export SOURCE_DATE_EPOCH
[ -f "$here/vendor/jpeg-js/decoder.js" ] || sh "$here/tools/vendor_jpeg.sh"
"$py" -I "$here/test/test_kinofetch.py"
node "$here/test/test_kino.js"
node "$here/test/test_proxy.js" >/dev/null
mkdir -p "$here/prebuilt"
cp "$ytdec" "$here/prebuilt/ytdec"
cp "$here/../../kit/tools/oapgen/gen.js" "$here/prebuilt/oapgen.js"
cp "$here/../../LICENSE" "$here/../../THIRD_PARTY_LICENSES" "$here/prebuilt/"
node "$MGU_STORE/deploy/hu" artifact "$here" --out "$here/dist"
