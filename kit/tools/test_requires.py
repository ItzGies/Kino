#!/usr/bin/env python3
"""Everything a component of mgu-repo.json requires can be installed on every iDrive it is for: it is in this repository
(for that iDrive too, at least that version, its files there) or in a source every MGU Store has. (31 Dec 2026: jap-node22
was in neither for iDrive 8, and Kino could not be installed there without another app's source.)"""
import json, os, sys
ROOT = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
# the Store's own catalog (robertnisipeanu/mgu-store) and its built-in source cauliflowermossgrape/idrive7-apps, both iDrives
STORE = {'mgu-deploy', 'mgu-python', 'mgu-render', 'mgu-inputgate'}
LIMIT = 100 * 1000 * 1000   # GitHub takes no larger file
ver = lambda v: tuple(int(x) for x in v.split('.'))
repo = json.load(open(os.path.join(ROOT, 'mgu-repo.json')))['components']
bad, own = [], {}
for c in repo:
    d = os.path.join(ROOT, c['path'])
    names = ['component.json'] if c['kind'] == 'tool' else ['app.json', 'mgu-app.json']
    m = next((json.load(open(os.path.join(d, n))) for n in names if os.path.exists(os.path.join(d, n))), None)
    if m is None:
        bad.append('%s: no manifest in %s' % (c['id'], c['path'])); continue
    if c['kind'] == 'tool':
        for f in m['files']:
            p = os.path.join(d, f['from'])
            if not os.path.isfile(p): bad.append('%s: %s is missing' % (c['id'], f['from']))
            elif os.path.getsize(p) > LIMIT: bad.append('%s: %s is too big for GitHub' % (c['id'], f['from']))
    own[c['id']] = {'v': m['version'], 'hmi': c.get('mguHmi') or m.get('mguHmi') or ['ID7', 'ID8'], 'req': c.get('requires') or m.get('requires') or {}}
def walk(cid, hmi, seen):
    for dep, v in sorted(own[cid]['req'].items()):
        if dep in seen: continue
        if dep in own:
            o = own[dep]
            if hmi not in o['hmi']: bad.append('%s needs %s, which is not for %s' % (cid, dep, hmi))
            if ver(o['v']) < ver(v): bad.append('%s needs %s %s, here is %s' % (cid, dep, v, o['v']))
            seen[dep] = o['v']; walk(dep, hmi, seen)
        elif dep in STORE: seen[dep] = v + '+ (Store)'
        else: bad.append('%s needs %s: not in this repository, not in the Store\'s own sources' % (cid, dep))
    return seen
for app in [c['id'] for c in repo if c['kind'] == 'app']:
    for hmi in own[app]['hmi']:
        print('%s on %s: %s' % (app, hmi, ', '.join('%s %s' % x for x in sorted(walk(app, hmi, {}).items()))))
for b in sorted(set(bad)): print('FAIL ' + b)
sys.exit(1 if bad else 0)
