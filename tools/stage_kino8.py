#!/usr/bin/env python3
# SPDX-License-Identifier: GPL-3.0-or-later
"""Kino's iDrive 8 app as the MGU Store installs it from this repository (a repo-tree source package):
dist/src/kn_kino8@<version>.tgz (python3 kit/tools/build.py --hmi ID8 kn_kino) unpacked into apps/kn_kino8/, its
staged tree renamed to apps/kn_kino8/package so that a new version changes files in place.
The head unit links src/boot.js against an installed app's oap-sdk and installs the tree (docs/IDRIVE8.md).
  python3 tools/stage_kino8.py            (CI runs it after the build and commits apps/kn_kino8)"""
import glob, io, json, os, shutil, sys, tarfile

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
OUT = os.path.join(ROOT, 'apps', 'kn_kino8')


def main():
    pkgs = sorted(glob.glob(os.path.join(ROOT, 'dist', 'src', 'kn_kino8@*.tgz')), key=os.path.getmtime)
    if not pkgs:
        sys.exit('no dist/src/kn_kino8@*.tgz: python3 kit/tools/build.py --hmi ID8 kn_kino first')
    with tarfile.open(pkgs[-1]) as tf:
        app = json.load(io.TextIOWrapper(tf.extractfile('mgu-app.json'), 'utf-8'))
        tree = app['tree']
        if os.path.isdir(OUT):
            shutil.rmtree(OUT)
        os.makedirs(OUT)
        for m in tf.getmembers():
            name = m.name
            if name.startswith('/') or '..' in name.split('/'):
                sys.exit('unsafe path in the package: ' + name)
            if name == tree or name.startswith(tree + '/'):
                name = 'package' + name[len(tree):]
            if m.isdir():
                os.makedirs(os.path.join(OUT, name), exist_ok=True)
            elif m.isfile():
                dst = os.path.join(OUT, name)
                os.makedirs(os.path.dirname(dst), exist_ok=True)
                with tf.extractfile(m) as src, open(dst, 'wb') as f:
                    shutil.copyfileobj(src, f)
                os.chmod(dst, 0o644)
    app['tree'] = 'package'
    with open(os.path.join(OUT, 'mgu-app.json'), 'w', encoding='utf-8', newline='\n') as f:
        json.dump(app, f, indent=2)
        f.write('\n')
    print('apps/kn_kino8: kn_kino8 %s from %s' % (app['version'], os.path.relpath(pkgs[-1], ROOT)))


if __name__ == '__main__':
    main()
