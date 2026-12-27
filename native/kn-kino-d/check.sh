#!/bin/sh
# mgu-deploy "check": the fetcher's imports and ffmpeg (a silent AAC frame) work in mgu-python, node22 loads the JPEG
# decoder; offline on purpose.
set -eu
d=$(cd "$(dirname "$0")" && pwd)
/var/opt/mgu-python/current/bin/python3 -I "$d/kinofetch.py" check >/dev/null
exec /var/opt/jap-node22/current/bin/node -e "require('$d/vendor/jpeg-js/decoder.js');require('$d/thumb.js');require('fs').accessSync('$d/vendor/webp-wasm/webp_dec.wasm')"
