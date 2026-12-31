#!/usr/bin/env python3
# SPDX-License-Identifier: GPL-3.0-or-later
"""Which parts of .github/workflows/prebuilt.yml a push needs: python3 tools/ci_plan.py [<the last commit it passed on>]
Prints native=, film=, tube=, app= (true|false), as $GITHUB_OUTPUT takes them. Compared with the last commit the whole
workflow passed on, not with the last push: what a failed run did not prove is tested again. All of it when that commit
is not known, or when the workflow itself changed. A file no rule knows under native/, apps/, kit/ or tools/: all."""
import re, subprocess, sys
ALL = ('native', 'film', 'tube', 'app')
RULES = [   # the first that matches
    (r'\.github/workflows/|tools/ci_plan\.py$', ALL),
    (r'apps/kn_kino8/|native/[^/]+/prebuilt/', ()),                 # made by the workflow (and jap-node22's: the check job)
    (r'(?!.*/test/)(native|apps|kit|tools)/.*\.md$', ()),
    (r'native/(ytdec|kn-ffmpeg)/', ('native', 'film', 'tube')),
    (r'native/kn-kino-d/remote', ('film', 'app')),                  # remote-strings.json: with the kit's languages
    (r'native/kn-tube-d/remote', ('tube', 'app')),
    (r'native/kn-kino-d/', ('film',)),
    (r'native/(kn-tube-d|ytaud)/', ('tube',)),
    (r'native/(jap-node22|mgu-render-id7-touch)/', ()),             # the check job
    (r'kit/tools/oapgen/', ('film', 'tube', 'app')),
    (r'kit/tools/test_(requires\.py|node8\.js)$', ()),              # the check job
    (r'(kit|apps/kn_kino)/|tools/stage_kino8\.py$', ('app',)),
    (r'tools/(release\.py|check_node8\.sh)$', ()),
    (r'(native|apps|kit|tools)/', ALL),
]


def plan(files):
    need = set()
    for f in files:
        need.update(next((parts for rule, parts in RULES if re.match(rule, f)), ()))
    return need


def main():
    base = sys.argv[1] if len(sys.argv) > 1 else ''
    need = set(ALL)
    if re.match(r'[0-9a-f]{40}$', base):
        r = subprocess.run(['git', 'diff', '--name-only', '--no-renames', base, 'HEAD'], capture_output=True, text=True)
        if r.returncode == 0:
            need = plan(r.stdout.split('\n'))
    for p in ALL:
        print('%s=%s' % (p, 'true' if p in need else 'false'))


if __name__ == '__main__':
    main()
