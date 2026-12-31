#!/bin/sh
# Makes prebuilt/node.gz (committed: the MGU Store installs this folder straight from GitHub): Node.js 22 LTS from
# nodejs.org's unofficial-builds (linux-x64-glibc-217: the head unit has glibc 2.27), its sha256 checked, without its
# debug info, its loader set to the head unit's, gzipped - GitHub takes no file over 100 MB. unpack.js undoes the gzip on
# the car. From JustAnotherPU/mgu-apps tools/jap-node22/build.sh (MIT, LICENSE.mgu-apps).
# Usage: ./build.sh [the tarball, already downloaded]      needs curl, tar with xz, sha256sum, strip, gzip, node
set -eu
here=$(cd "$(dirname "$0")" && pwd)
V=v22.23.4
NAME=node-$V-linux-x64-glibc-217
# https://unofficial-builds.nodejs.org/download/release/v22.23.4/SHASUMS256.txt
SHA256=021b9ef3861926d32d0323c24a554c29f26d95895bfc56f5fdc3c2be7d062aa5
t=$(mktemp -d); trap 'rm -rf "$t"' EXIT
if [ $# -gt 0 ]; then cp "$1" "$t/n.tar.xz"; else curl -fL --retry 3 -o "$t/n.tar.xz" "https://unofficial-builds.nodejs.org/download/release/$V/$NAME.tar.xz"; fi
echo "$SHA256  $t/n.tar.xz" | sha256sum -c -
tar -xJf "$t/n.tar.xz" -C "$t" "$NAME/bin/node" "$NAME/LICENSE"
strip "$t/$NAME/bin/node"
node "$here/set-loader.js" "$t/$NAME/bin/node" /lib/ld-linux-x86-64.so.2
mkdir -p "$here/prebuilt"
gzip -9 -n -c "$t/$NAME/bin/node" > "$here/prebuilt/node.gz"
sha256sum "$t/$NAME/bin/node" | cut -d' ' -f1 > "$here/prebuilt/node.sha256"
cp "$t/$NAME/LICENSE" "$here/prebuilt/LICENSE"
ls -l "$here/prebuilt"
