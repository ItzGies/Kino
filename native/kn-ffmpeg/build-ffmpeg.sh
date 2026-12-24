#!/bin/sh
# SPDX-License-Identifier: GPL-3.0-or-later
# Builds the minimal FFmpeg Kino needs (LGPL parts only) into <out>/ffmpeg and <out>/ffprobe:
#   https (OpenSSL, linked statically) with reconnects; MKV/MP4/TS/AVI demuxers; H.264 copied (h264_mp4toannexb);
#   AAC, AC-3, E-AC-3, DTS, TrueHD, MP3, Opus, FLAC, Vorbis, PCM decoders; the native AAC encoder; MPEG-TS and ADTS
#   muxers; lavfi's anullsrc (the silent frame).
# glibc stays dynamic: build it on Ubuntu 18.04 (glibc 2.27, the MGU's) so it runs on the car; the GitHub workflow
# does that in docker (.github/workflows/prebuilt.yml). On a newer system it builds and runs there (tests).
# Usage: sh build-ffmpeg.sh <out dir> [jobs]
set -eu
FFMPEG_VERSION=6.1.2
FFMPEG_SHA256=3b624649725ecdc565c903ca6643d41f33bd49239922e45c9b1442c63dca4e38
out=$(mkdir -p "$1" && cd "$1" && pwd)
# the MGU has its loader at /lib/ld-linux-x86-64.so.2 and no /lib64 (ytdec and mgu-render link the same way)
LOADER=${LOADER:-/lib/ld-linux-x86-64.so.2}
jobs=${2:-$(nproc 2>/dev/null || echo 2)}
work=$(mktemp -d)
cd "$work"
curl -fsSL --retry 3 -o ffmpeg.tar.xz "https://ffmpeg.org/releases/ffmpeg-${FFMPEG_VERSION}.tar.xz"
echo "$FFMPEG_SHA256  ffmpeg.tar.xz" | sha256sum -c -
tar -xJf ffmpeg.tar.xz
cd "ffmpeg-${FFMPEG_VERSION}"
# OpenSSL and zlib statically: a folder holding only their .a files, searched first (the car has neither .so version)
mkdir -p "$work/static"
for l in ssl crypto z; do
  a=$(for d in /usr/lib/x86_64-linux-gnu /usr/lib64 /usr/lib /usr/local/lib; do [ -f "$d/lib$l.a" ] && echo "$d/lib$l.a" && break; done)
  [ -n "$a" ] || { echo "build-ffmpeg.sh: lib$l.a missing (libssl-dev, zlib1g-dev)" >&2; exit 1; }
  ln -sf "$a" "$work/static/lib$l.a"
done
./configure \
  --disable-everything --disable-autodetect --disable-doc --disable-debug --disable-shared --enable-static \
  --disable-ffplay --enable-ffmpeg --enable-ffprobe \
  --enable-avdevice --enable-avfilter --enable-swresample \
  --enable-openssl --enable-zlib --pkg-config-flags=--static \
  --extra-ldflags="-static-libgcc -L$work/static -Wl,--dynamic-linker=$LOADER" --extra-libs='-ldl -lpthread' \
  --enable-protocol=file,pipe,http,https,httpproxy,tcp,tls,crypto \
  --enable-demuxer=matroska,mov,mpegts,avi,aac,ac3,eac3,dts,mp3,wav,flac,ogg \
  --enable-muxer=mpegts,adts,null \
  --enable-decoder=h264,aac,aac_latm,ac3,eac3,dca,truehd,mlp,mp2,mp3,opus,flac,vorbis,pcm_u8,pcm_s16le,pcm_s16be,pcm_s24le,pcm_s32le,pcm_f32le,pcm_f64le,pcm_bluray,pcm_dvd \
  --enable-encoder=aac,pcm_s16le \
  --enable-parser=h264,aac,aac_latm,ac3,dca,mlp,mpegaudio,opus,flac,vorbis \
  --enable-bsf=h264_mp4toannexb,aac_adtstoasc,extract_extradata \
  --enable-indev=lavfi \
  --enable-filter=anullsrc,aresample,aformat,anull,abuffer,abuffersink,buffer,buffersink,null,format,atrim,trim,asetnsamples,acompressor,alimiter,equalizer,highpass,asplit,bandpass,astats,ametadata,amerge,asetpts
make -j"$jobs"
strip ffmpeg ffprobe
readelf -l ffmpeg | grep -q "interpreter: $LOADER]" || { echo "build-ffmpeg.sh: wrong program interpreter" >&2; exit 1; }
# nothing but glibc may be dynamic
bad=$(readelf -d ffmpeg ffprobe | sed -n 's/.*(NEEDED).*\[\(.*\)\]/\1/p' | grep -v -E '^lib(c|m|dl|pthread|rt)\.so\.[0-9]+$' || true)
[ -z "$bad" ] || { echo "build-ffmpeg.sh: needs more than glibc: $bad" >&2; exit 1; }
cp ffmpeg ffprobe "$out/"
cp COPYING.LGPLv2.1 "$out/COPYING.LGPLv2.1"
printf 'FFmpeg %s (https://ffmpeg.org), built by native/kn-ffmpeg/build-ffmpeg.sh from the release tarball (sha256 %s)\nwith only LGPL parts; OpenSSL and zlib linked statically. Source: https://ffmpeg.org/releases/ffmpeg-%s.tar.xz\n' \
  "$FFMPEG_VERSION" "$FFMPEG_SHA256" "$FFMPEG_VERSION" > "$out/readme.txt"
cd /
rm -rf "$work"
ls -la "$out"
