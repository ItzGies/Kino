#!/bin/sh
# SPDX-License-Identifier: GPL-3.0-or-later
# kn-check8: what this head unit can run, for Kino's iDrive 8 version (docs/IDRIVE8.md). Read-only: it changes
# nothing, starts nothing, sends nothing. It only prints, to its own journal, which the Store's Settings > Save logs
# puts in the archive the phone page's Logs downloads. No VIN, no addresses. Always exits 0.
section() { echo "KINO-CHECK ## $1"; }
run() { "$@" 2>&1 | sed 's/^/KINO-CHECK   /'; }
has() { if [ -e "$1" ]; then echo "KINO-CHECK   yes $1"; else echo "KINO-CHECK   no  $1"; fi; }
# the first file of that name under the usual library folders
findlib() {
    for dir in /lib /usr/lib /lib/x86_64-linux-gnu /usr/lib/x86_64-linux-gnu /usr/lib64 /opt/*/lib; do
        if [ -e "$dir/$1" ]; then echo "$dir/$1"; return 0; fi
    done
    return 1
}

echo "KINO-CHECK begin kn-check8 0.1.1"

section "unit"
run uname -m
run sh -c '/lib/libc.so.6 2>/dev/null | head -1'
run sh -c 'ldd --version 2>/dev/null | head -1'
has /lib/ld-linux-x86-64.so.2
has /lib64
run sh -c "grep -E '^(NAME|VERSION)=' /etc/os-release"

section "mainapp"
run sh -c 'ls -d /usr/lib/oap-mainapp* 2>&1'

section "runtimes"
run sh -c '/usr/bin/node --version 2>&1'
run sh -c '/var/opt/jap-node22/current/bin/node --version 2>&1'
run sh -c '/var/opt/mgu-python/current/bin/python3 --version 2>&1'
has /usr/lib/someip.node

# ytdec (the video decoder) needs GLIBC 2.17, GLIBCXX 3.4.21, CXXABI 1.3.9 and Intel's media libraries below;
# Kino's ffmpeg needs only GLIBC 2.27 (the C library).
section "ytdec libraries"
for lib in libmfxhw64.so libmfxhw64.so.1 libva.so.1 libva-drm.so.1 libva.so.2 libva-drm.so.2 libstdc++.so.6 libgcc_s.so.1; do
    p=$(findlib "$lib") && run ls -lL "$p" || echo "KINO-CHECK   no  $lib"
done
cxx=$(findlib libstdc++.so.6)
if [ -n "$cxx" ]; then
    for v in GLIBCXX_3.4.21 CXXABI_1.3.9; do
        if grep -q "$v" "$cxx" 2>/dev/null; then echo "KINO-CHECK   yes $v"; else echo "KINO-CHECK   no  $v"; fi
    done
fi
run sh -c 'ls /dev/dri 2>&1'

section "space"
run sh -c 'df -h /var/opt /dev/shm 2>&1'
run sh -c 'free -m 2>&1'

section "players"
run sh -c "grep -o '\"DynamicMediaPlayer[A-Za-z0-9]*\"' /etc/oap/someip/someip-interfaces.json 2>&1 | sort -u"
run sh -c "printf 'OapGenericMedia mentions: '; grep -c OapGenericMedia /etc/oap/someip/someip-interfaces.json 2>&1"

section "sound devices"
run sh -c 'cat /proc/asound/cards 2>&1'
run sh -c 'ls /dev/snd 2>&1'

section "installed"
run sh -c 'ls /var/opt 2>&1'
run sh -c "grep -m1 '\"version\"' /var/opt/mgu-render/current/component.json 2>&1"

section "beemtube"
run sh -c 'cat /var/opt/jap-ridetube-d/state/sound.json 2>&1'

echo "KINO-CHECK end"
exit 0
