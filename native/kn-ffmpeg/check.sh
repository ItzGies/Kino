#!/bin/sh
# mgu-deploy "check": both binaries run on this head unit, with what Kino uses in them.
set -eu
d=$(cd "$(dirname "$0")" && pwd)
"$d/bin/ffprobe" -hide_banner -version >/dev/null
"$d/bin/ffmpeg" -hide_banner -protocols 2>/dev/null | grep -qx '  https'
"$d/bin/ffmpeg" -hide_banner -bsfs 2>/dev/null | grep -qx 'h264_mp4toannexb'
"$d/bin/ffmpeg" -hide_banner -v error -f lavfi -i anullsrc=r=48000:cl=stereo -t 0.1 -c:a aac -f adts - >/dev/null
