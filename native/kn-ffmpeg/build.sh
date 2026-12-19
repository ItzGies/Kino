#!/bin/sh
# Fetches the pinned static FFmpeg build, puts ffmpeg, ffprobe and their licence texts in build/, packs dist/.
# Usage: MGU_STORE=<a clone of the MGU Store> ./build.sh
# The archive is checked against FFMPEG_SHA256 below; the build stops while it is empty.
#
# Pinning it, once (on your computer, never on the car):
#   curl -fLO https://johnvansickle.com/ffmpeg/old-releases/ffmpeg-6.0.1-amd64-static.tar.xz
#   curl -fLO https://johnvansickle.com/ffmpeg/old-releases/ffmpeg-6.0.1-amd64-static.tar.xz.md5
#   md5sum -c ffmpeg-6.0.1-amd64-static.tar.xz.md5 && sha256sum ffmpeg-6.0.1-amd64-static.tar.xz
# then write that sha256 into FFMPEG_SHA256 and commit it.
#
# Why this build: it is fully static (no glibc version to match: the MGU runs glibc 2.27, older than most
# prebuilt FFmpegs need) and it has gnutls for https, the matroska/mov demuxers, h264_mp4toannexb, the AC-3/E-AC-3/DTS/
# TrueHD decoders and the AAC encoder. A slimmer FFmpeg configured for just those would be ~10 MB instead of ~150 MB.
set -eu
FFMPEG_VERSION=6.0.1
FFMPEG_URL="https://johnvansickle.com/ffmpeg/old-releases/ffmpeg-${FFMPEG_VERSION}-amd64-static.tar.xz"
FFMPEG_SHA256=""
here=$(cd "$(dirname "$0")" && pwd)
[ -n "$FFMPEG_SHA256" ] || { echo "build.sh: FFMPEG_SHA256 is empty: pin the archive first (see the top of this file)" >&2; exit 1; }
mkdir -p "$here/build" "$here/.cache"
tgz="$here/.cache/ffmpeg-${FFMPEG_VERSION}.tar.xz"
[ -f "$tgz" ] || curl -fL --retry 3 -o "$tgz" "$FFMPEG_URL"
got=$( (sha256sum "$tgz" 2>/dev/null || shasum -a 256 "$tgz") | cut -d' ' -f1)
[ "$got" = "$FFMPEG_SHA256" ] || { echo "build.sh: sha256 $got, expected $FFMPEG_SHA256" >&2; rm -f "$tgz"; exit 1; }
tmp=$(mktemp -d)
tar -xJf "$tgz" -C "$tmp"
src=$(find "$tmp" -maxdepth 1 -type d -name 'ffmpeg-*-amd64-static' | head -1)
cp "$src/ffmpeg" "$src/ffprobe" "$src/GPLv3.txt" "$src/readme.txt" "$here/build/"
rm -rf "$tmp"
file "$here/build/ffmpeg" | grep -q 'statically linked' || { echo "build.sh: ffmpeg is not static" >&2; exit 1; }
echo "build/: ffmpeg $(du -h "$here/build/ffmpeg" | cut -f1), ffprobe $(du -h "$here/build/ffprobe" | cut -f1)"
# the Store's packer, as the other tools: dist/kn-ffmpeg@<version>.tgz
: "${MGU_STORE:?set MGU_STORE to a clone of github.com/robertnisipeanu/mgu-store (its deploy/hu packs the tool kit)}"
node "$MGU_STORE/deploy/hu" artifact "$here" --out "$here/dist"
