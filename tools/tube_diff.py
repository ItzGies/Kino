#!/usr/bin/env python3
# SPDX-License-Identifier: GPL-3.0-or-later
"""What changed in ItzGies/iDrive8-RideTube's service since native/kn-tube-d was taken from it.

Usage: tools/tube_diff.py <a checkout of github.com/ItzGies/iDrive8-RideTube> [file ...]

The fork's native/jap-ridetube-d is read with Kino's renames applied (the same table as when it was copied), then
compared with native/kn-tube-d: what is left is either the fork's new work (to take) or Kino's own changes (keep).
Kino's own files are left out: sound7.js and audio7.js (iDrive 7's sound, from kn-kino-d), and sound.js, which is
kn-kino-d's audio8/sound.js (the fork's with two names as settings) - compare that one with
native/kn-kino-d/audio8/sound.js by hand when the fork's changes. ytaud is compared too (native/ytaud).
"""
import difflib, os, sys

RENAMES = [('/run/jap-ridetube-media', '/run/kn-tube-media'), ('jap-ridetube-d', 'kn-tube-d'),
           ('jap_ridetube8', 'kn_kino8'), ("'jap_ridetube.json'", "'kn_kino.json'"), ('/^jap_ridetube/', '/^kn_kino/'),
           ('/jap_ridetube/', '/kn_kino/'), ('/jap-ridetube|', '/kn-tube|'), ('!/jap-ridetube/', '!/kn-tube/')]
KINO_ONLY = {'sound7.js', 'audio7.js', 'sound.js'}
SKIP_DIRS = {'build', 'dist', 'node_modules', 'prebuilt', 'download'}
HERE = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))


def files(root):
    out = []
    for d, dirs, fs in os.walk(root):
        dirs[:] = [x for x in dirs if x not in SKIP_DIRS]
        out += [os.path.relpath(os.path.join(d, f), root) for f in fs]
    return out


def read(p, rename):
    try:
        t = open(p, encoding='utf-8').read()
    except (UnicodeDecodeError, FileNotFoundError):
        return None
    if rename:
        for a, b in RENAMES:
            t = t.replace(a, b)
    return t.splitlines(keepends=True)


def main():
    if len(sys.argv) < 2:
        sys.exit(__doc__)
    fork, only = sys.argv[1], set(sys.argv[2:])
    pairs = [(os.path.join(fork, 'native/jap-ridetube-d'), os.path.join(HERE, 'native/kn-tube-d'), True),
             (os.path.join(fork, 'native/ytaud'), os.path.join(HERE, 'native/ytaud'), False)]   # (ytaud kept as it is)
    changed = 0
    for src, dst, ren in pairs:
        back = lambda r: r.replace('kn-tube-d', 'jap-ridetube-d') if ren else r
        for rel in sorted(set(files(src)) | set(back(r) for r in files(dst))):
            if os.path.basename(rel) in KINO_ONLY or rel.startswith('test/_'):
                continue
            name = rel.replace('jap-ridetube-d', 'kn-tube-d') if ren else rel
            if only and rel not in only and name not in only:
                continue
            a = read(os.path.join(src, rel), ren)
            b = read(os.path.join(dst, name), False)
            if a == b:
                continue
            changed += 1
            if a is None or b is None:
                print(('only in Kino: ' if a is None else 'only in the fork: ') + name)
                continue
            sys.stdout.writelines(difflib.unified_diff(a, b, 'fork/' + rel, 'kino/' + name))
    print('%d file(s) differ' % changed, file=sys.stderr)


if __name__ == '__main__':
    main()
