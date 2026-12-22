'use strict';
// SPDX-License-Identifier: GPL-3.0-or-later
// kn-kino-d on iDrive 8: the sound class from BeeMTube2 (github.com/waliworld/iDrive8-RideTube, jap-ridetube-d 8.0.0's
// ytd.js, Audio and the helpers it uses), unchanged but for this header and DEFAULTS below. iDrive 8 has no
// OapGenericMedia player: a play goes to sound.js (BeeMTube2's too), which tries the ways to sound until one plays and
// keeps it (state/sound.json). On a G-series iDrive 8 (22w38) the way kept was DynamicMediaPlayerTempMedia with the
// file's path, times in ms (docs/IDRIVE8.md). audio8/index.js adapts it to the daemon's interface (audio7.js's).
// Node 8: no ?. / ?? / catch without binding.
const fs = require('fs');
const path = require('path');
const cp = require('child_process');

// the audio route on iDrive 7 (measured on the car); state/audio.json overrides them (see Audio.init)
const SOURCE_ID = 1046, SINK_ID = 1024, MEDIA_INSTANCE = 'OapGenericMedia';

// where MainApp keeps the SOME/IP interface descriptions: iDrive 7 (oap-mainapp), iDrive 8 (oap-mainapp21)
const SRC_GENS = ['/usr/lib/oap-mainapp/src-gen', '/usr/lib/oap-mainapp/src-gen/someip',
    '/usr/lib/oap-mainapp21/src-gen/someip', '/usr/lib/oap-mainapp21/src-gen'];

function sleep(ms) { return new Promise(function (r) { setTimeout(r, ms); }); }

function withTimeout(p, ms, what) {
    return new Promise(function (resolve, reject) {
        const t = setTimeout(function () { reject(new Error(what + ' timed out')); }, ms);
        p.then(function (v) { clearTimeout(t); resolve(v); }, function (e) { clearTimeout(t); reject(e); });
    });
}

// ---------------------------------------------------------------- audio: BMW MediaPlayer
// The two interfaces the sound needs, and the files MainApp describes them in.
const CC_ID = 'org.genivi.am.commandinterface.CommandControl';

const MP_ID = 'de.bmw.infotainment.entertainment.mediaplayer.MediaPlayer';

const CC_FILE = CC_ID.replace(/\./g, '_') + '.json';

const MP_FILE = MP_ID.replace(/\./g, '_') + '.json';

// the same interfaces under a numbered name (iDrive 8 numbers its HMI's: remote2.RemoteHmiApplication2)
const CC_LIKE = /(^|_)commandinterface\d*_CommandControl\d*\.json$/i;

const MP_LIKE = /(^|_)mediaplayer\d*_MediaPlayer\d*\.json$/i;

// what the calls below use of each (the Diagnostics page names what a description lacks)
const CC_NEEDS = ['connect', 'disconnect', 'listOfMainConnections', 'listOfMainSources', 'listOfMainSinks'];

const MP_NEEDS = ['playFile', 'sendButtonEvent', 'setTime', 'playerState', 'currentItemTime', 'playbackErrorEvent'];

const MAX_IFACE_JSON = 4 << 20, MAX_CATALOG = 64 << 20;

/* The parsed JSON of a regular file of at most max bytes; undefined otherwise. */
function readJsonCapped(file, max) {
    try {
        const st = fs.statSync(file);
        if (!st.isFile() || st.size > max) return undefined;
        return JSON.parse(fs.readFileSync(file, 'utf8'));
    } catch (e) { return undefined; }
}

/* The instance names a description has, or null when it lists none. */
function instancesOf(cfg) {
    const v = cfg && cfg.instances;
    if (Array.isArray(v)) return v.map((x) => (x && typeof x === 'object' ? String(x.name || x.instance || x.id || '') : String(x))).filter(Boolean);
    return v && typeof v === 'object' ? Object.keys(v) : null;
}

/* The names a description offers (its methods, fields, attributes, broadcasts and events), or null when it has no such lists. */
function offered(cfg) {
    let out = null;
    ['methods', 'fields', 'attributes', 'broadcasts', 'events'].forEach((k) => {
        const v = cfg && cfg[k];
        if (!v || typeof v !== 'object') return;
        out = (out || []).concat(Array.isArray(v) ? v.map((x) => String(x && typeof x === 'object' ? x.name : x)) : Object.keys(v));
    });
    return out;
}

/* The SOME/IP ids a description gives its service and an instance ({ service, instance }: numbers, or null where it
 * does not say them as MainApp's descriptions do: serviceId, instances: { name: id }). */
function idsOf(cfg, inst) {
    const num = (v) => (typeof v === 'number' && isFinite(v) ? v : typeof v === 'string' && /^(0x[0-9a-f]+|\d+)$/i.test(v) ? Number(v) : null);
    const i = cfg && cfg.instances && !Array.isArray(cfg.instances) ? cfg.instances[inst] : null;
    return { service: num(cfg && cfg.serviceId), instance: num(i && typeof i === 'object' ? (i.instanceId !== undefined ? i.instanceId : i.id) : i) };
}

const hex = (n) => (n === null || n === undefined ? '?' : '0x' + n.toString(16));

function errText(e) {
    if (e && typeof e === 'object' && !e.message) { try { return JSON.stringify(e); } catch (x) { /* as a string below */ } }
    return String(e && e.message || e);
}

/* An interface description in short, for the page: its methods with their arguments and answers, its other
 * sections (fields, events) with their types, and every enumeration once (E1, E2, ...). Read as MainApp's
 * descriptions are written: { methods: { name: { id, schema: { t: 'Struct', e: [{ n, t, e }] }, retSchema } } }, a type
 * { t, e } with e the members (Struct, Union), the element (arrays) or the names (Enum). Lines. */
function describeIface(cfg) {
    const enums = [], seen = {};
    const en = (e) => { const k = JSON.stringify(e); if (seen[k] === undefined) { seen[k] = enums.length; enums.push(e); } return 'E' + (seen[k] + 1); };
    const ty = (n, depth) => {
        if (!n || typeof n !== 'object') return String(n);
        if (depth > 8) return '...';
        if (n.t === 'Enum' && n.e && typeof n.e === 'object' && !Array.isArray(n.e)) return en(n.e);
        if (Array.isArray(n.e)) {
            const parts = n.e.map((m) => (m && m.n !== undefined ? m.n + ':' : '') + ty(m, depth + 1));
            return n.t === 'Union' ? '(' + parts.join(' | ') + ')' : '{' + parts.join(', ') + '}';
        }
        if (n.e && typeof n.e === 'object') return ty(n.e, depth + 1) + '[]';
        return n.t !== undefined ? String(n.t) : JSON.stringify(n).slice(0, 120);
    };
    const members = (sc) => (sc && Array.isArray(sc.e) ? sc.e.map((m) => (m && m.n !== undefined ? m.n + ':' : '') + ty(m, 1)).join(', ') : sc ? ty(sc, 1) : '');
    const out = [];
    Object.keys(cfg || {}).forEach((k) => {
        const v = cfg[k];
        if (k === 'name' || k === 'serviceId' || k === 'instances') return;
        if (!v || typeof v !== 'object' || Array.isArray(v)) { out.push(k + ': ' + String(JSON.stringify(v)).slice(0, 300)); return; }
        const names = Object.keys(v);
        if (names.every((n) => !v[n] || typeof v[n] !== 'object')) { out.push(k + ': ' + JSON.stringify(v).replace(/"/g, '').slice(0, 300)); return; }
        out.push(k + ' (' + names.length + '): ' + names.map((n) => {
            const x = v[n] || {};
            if (!x.schema && !x.retSchema && x.t === undefined) return n + ' ' + JSON.stringify(x).replace(/"/g, '').slice(0, 160);
            return n + (k === 'methods' || x.retSchema ? '(' + members(x.schema) + ')' + (x.retSchema ? ' -> ' + members(x.retSchema) : '') : ': ' + (x.schema ? ty(x.schema, 1) : ty(x, 1)));
        }).join(' | '));
    });
    enums.forEach((e, i) => out.push('E' + (i + 1) + ' = ' + JSON.stringify(e).replace(/"/g, '').replace(/,/g, ', ')));
    return out.map((l) => (l.length > 9000 ? l.slice(0, 9000) + ' ... (+' + (l.length - 9000) + ' more)' : l));
}

function Audio(opts, handlers) {
    this.opts = opts;
    this.h = handlers; // {time(v), state(v), error(v)}
    this.cc = null;
    this.mp = null;
    this.connId = null;
    this.src = SOURCE_ID;
    this.sink = SINK_ID;
    this.srcListed = null;  // the audio manager lists our source / sink (null: it gave no list)
    this.sinkListed = null;
    this.building = {};     // 'name|description|instance' -> its proxy, built and started (a try that timed out is joined by the next)
    this.used = null;       // the player in use: { file, cfg, inst, px }
    this.heard = [];        // the players whose events are subscribed (listen)
    this.listed = null;     // the audio manager's lists as last read (lists)
    this.px = { cc: null, mp: null }; // the proxies as they come up (the Diagnostics page asks them)
    this.made = {};         // interface id -> the generator's answer (generate), asked once
    // where the start is and what the car answered: the app's Diagnostics page (Daemon.diagLines), and the reason a
    // play gets while the audio is not up (why)
    this.diag = { stage: 'not started', error: null, short: null, tries: 0, ready: false, binding: null,
        cc: null, mp: null, sources: null, sinks: null, conns: null, notes: [], play: null, events: {}, players: null };
}
/* Said once in the log and kept for the Diagnostics page (the last 8). */
Audio.prototype.note = function (m) {
    const n = this.diag.notes;
    if (n.indexOf(m) >= 0) return;
    n.push(m);
    if (n.length > 8) n.shift();
    this.opts.log(m);
};
// An interface description: the first folder (srcGen, else srcGens in order) that has the file. iDrive 7 keeps them in
// oap-mainapp/src-gen, iDrive 8 in oap-mainapp21/src-gen/someip.
Audio.prototype.iface = function (file) {
    const dirs = this.opts.srcGen ? [this.opts.srcGen] : this.opts.srcGens || SRC_GENS;
    for (const d of dirs) {
        const p = path.join(d, file);
        let cfg = null;
        try { cfg = JSON.parse(fs.readFileSync(p, 'utf8')); } catch (e) { continue; }
        if (!this.ifaceLogged) this.opts.log('interfaces from ' + d);
        this.ifaceLogged = true;
        this.ifaceFile = p;
        return cfg;
    }
    throw new Error('no ' + file + ' in ' + dirs.join(', '));
};
/* The someipInterfaces/ of the installed apps: the app manager writes a description there for every interface an
 * app's manifest names. */
Audio.prototype.appDirs = function () {
    const root = this.opts.oapRoot;
    if (!root) return [];
    let names = [];
    try { names = fs.readdirSync(root).filter((n) => /^oap_\d+$/.test(n)).sort(); } catch (e) { return []; }
    return names.map((n) => path.join(root, n, 'someipInterfaces'));
};
/* Every description of CommandControl ('cc') or the MediaPlayer ('mp') this head unit has, the likeliest first: its
 * file in each of MainApp's folders, files named like it there (a numbered interface), then the same two in the
 * installed apps' someipInterfaces/: [{ file, cfg, insts, exact, app }]. */
Audio.prototype.candidates = function (kind) {
    const file = kind === 'cc' ? CC_FILE : MP_FILE, like = kind === 'cc' ? CC_LIKE : MP_LIKE;
    const out = [];
    const add = (p, exact, app) => {
        const cfg = readJsonCapped(p, MAX_IFACE_JSON);
        if (cfg && typeof cfg === 'object') out.push({ file: p, cfg: cfg, insts: instancesOf(cfg) || [], exact: exact, app: app });
    };
    const scan = (dirs, app) => {
        dirs.forEach((d) => add(path.join(d, file), true, app));
        dirs.forEach((d) => {
            let names = [];
            try { names = fs.readdirSync(d); } catch (e) { return; }
            names.filter((n) => n !== file && like.test(n)).sort().forEach((n) => add(path.join(d, n), false, app));
        });
    };
    scan(this.opts.srcGen ? [this.opts.srcGen] : this.opts.srcGens || SRC_GENS, false);
    scan(this.appDirs(), true);
    return out;
};
/* The description of CommandControl ('cc') or the MediaPlayer ('mp') as { cfg, file }, with the instance wanted:
 *   1. its file in MainApp's folders (iface: where iDrive 7 has it);
 *   2. the same file in an installed app's someipInterfaces/;
 *   3. a file named like it (a numbered interface) in either;
 *   4. made from the unit's interface catalog by the app manager's own generator (generate).
 * Of several, the one that has the instance wanted, else the one with the most instances. None: the error of 1,
 * which names MainApp's folders. */
Audio.prototype.describe = function (kind, want) {
    const file = kind === 'cc' ? CC_FILE : MP_FILE;
    const name = kind === 'cc' ? 'CommandControl' : 'MediaPlayer';
    let first;
    let got = null;
    try { got = { cfg: this.iface(file), file: this.ifaceFile }; } catch (e) { first = e; }
    if (got) {
        // iDrive 8's MainApp keeps a CommandControl description without the lists of sources and sinks: an installed
        // app's own (the app manager made it of the same interface) that lacks nothing is used instead - still one proxy
        const has = offered(got.cfg), lacks = has && kind === 'cc' ? CC_NEEDS.filter((n) => has.indexOf(n) < 0) : [];
        if (!lacks.length) return got;
        const full = this.candidates(kind).filter((c) => {
            const h = offered(c.cfg);
            return c.app && c.exact && h && CC_NEEDS.every((n) => h.indexOf(n) >= 0) && (!c.insts.length || c.insts.indexOf(want) >= 0);
        })[0];
        if (!full) return got;
        this.note('MainApp\'s CommandControl description lacks ' + lacks.join(', ') + ': using ' + full.file);
        return { cfg: full.cfg, file: full.file };
    }
    const all = this.candidates(kind).filter((c) => c.app || !c.exact);
    const cands = all.some((c) => c.exact) ? all.filter((c) => c.exact) : all;
    if (cands.length) {
        const has = (c) => (c.insts.indexOf(want) >= 0 ? 1 : 0);
        cands.sort((x, y) => has(y) - has(x) || y.insts.length - x.insts.length);
        this.note('the ' + name + ' description is not in MainApp\'s folders: using ' + cands[0].file);
        return { cfg: cands[0].cfg, file: cands[0].file };
    }
    const made = this.generate(kind === 'cc' ? CC_ID : MP_ID);
    if (made.cfg) return { cfg: made.cfg, file: made.from };
    first.short = 'this head unit has no description of the ' + name + ' interface';
    first.generator = made.error;
    throw first;
};
/* The description of interface id, made as the app manager makes an installed app's: its generator (a module of
 * MainApp's AppManagement bundle - a browserify bundle, taken without its entry so that nothing but the generator
 * runs) given the unit's interface catalog and a manifest that names the interface. Asked once per interface:
 * { cfg, from } or { error }. */
Audio.prototype.generate = function (id) {
    if (this.made[id]) return this.made[id];
    let r;
    try { r = this.generateNow(id); } catch (e) { r = { error: 'the generator failed: ' + errText(e) }; }
    this.made[id] = r;
    if (r.cfg) this.note('the description of ' + id + ' was made from ' + r.from);
    return r;
};
Audio.prototype.generateNow = function (id) {
    const cats = this.opts.catalogs || [], gens = this.opts.generators || [];
    const cat = cats.filter((p) => fs.existsSync(p))[0];
    if (!cat) return { error: 'no interface catalog' + (cats.length ? ' (' + cats.join(', ') + ')' : '') };
    const db = readJsonCapped(cat, MAX_CATALOG);
    const ifs = db && db.interfaces && typeof db.interfaces === 'object' ? db.interfaces : null;
    if (!ifs) return { error: cat + ' is not an interface catalog' };
    if (!Object.prototype.hasOwnProperty.call(ifs, id)) return { error: cat + ' has no ' + id };
    const tail = /,\{\},\[[\d,]*\]\)\s*;?\s*$/;
    const said = [];
    for (const g of gens) {
        let text = null;
        try { if (fs.statSync(g).size <= MAX_CATALOG) text = fs.readFileSync(g, 'utf8'); } catch (e) { continue; }
        const m = text && /"someip-interfaces-generator\/IFConfigGenerator(?:\.js)?":(\d+)/.exec(text);
        if (!m || !tail.test(text)) { said.push(g + ' has no generator this service can load'); continue; }
        // eslint-disable-next-line no-new-func
        const req = new Function('require', 'return ' + text.replace(tail, ',{},[])'))(require);
        const out = req(m[1]).generate(db, { proxies: { [id]: '*' } });
        const cfg = out && out[id];
        if (cfg && typeof cfg === 'object') return { cfg: cfg, from: cat + ' (generator of ' + g + ')' };
        said.push(g + ': its generator gave no ' + id);
    }
    return { error: said.length ? said.join('; ') : 'no generator' + (gens.length ? ' (' + gens.join(', ') + ')' : '') };
};
/* The audio manager's interfaces for the players of its sources (through them a player says that its source plays),
 * described from the unit's catalog as generate() does, as lines for the page. Asked for only once a way took samples
 * and was not heard: a source that is connected and still silent may wait for such a word. */
Audio.prototype.amPlayerIfaces = function () {
    if (this.amIf) return this.amIf;
    const out = [];
    const cat = (this.opts.catalogs || []).filter((p) => fs.existsSync(p))[0];
    const db = cat ? readJsonCapped(cat, MAX_CATALOG) : null;
    const ids = db && db.interfaces && typeof db.interfaces === 'object' ? Object.keys(db.interfaces).filter((k) => /(^|\.)(AmPlayerState|AmSourceControl)$/.test(k)).slice(0, 3) : [];
    if (!ids.length) out.push('None in the interface catalog' + (cat ? ' ' + cat : ' (no catalog)') + '.');
    ids.forEach((id) => {
        const r = this.generate(id);
        if (!r.cfg) { out.push(id + ': not described (' + r.error + ')'); return; }
        let lines;
        try { lines = describeIface(r.cfg); } catch (e) { lines = ['could not be printed: ' + errText(e)]; }
        out.push(id + ' | service ' + hex(idsOf(r.cfg, '').service) + ' | instances: ' + ((instancesOf(r.cfg) || []).slice(0, 16).join(', ') || 'none listed'));
        lines.forEach((l) => out.push('  ' + l.slice(0, 1800)));
    });
    this.amIf = out;
    return out;
};
/* The interfaces of the unit's catalog that have a method of this name (what BMW's own player code was read to
 * ask beside the player), described as generate() does: lines for the page. Nothing is asked of the car. */
Audio.prototype.ifacesWith = function (method) {
    this.withM = this.withM || {};
    if (this.withM[method]) return this.withM[method];
    const out = [];
    const cat = (this.opts.catalogs || []).filter((p) => fs.existsSync(p))[0];
    const db = cat ? readJsonCapped(cat, MAX_CATALOG) : null;
    const ifs = db && db.interfaces && typeof db.interfaces === 'object' ? db.interfaces : null;
    const needle = '"' + method + '"';
    const ids = ifs ? Object.keys(ifs).filter((k) => { try { return JSON.stringify(ifs[k]).indexOf(needle) >= 0; } catch (e) { return false; } }) : [];
    if (!ids.length) out.push(method + ': in no interface of the catalog' + (cat ? '' : ' (no catalog)'));
    ids.slice(0, 3).forEach((id) => {
        const r = this.generate(id);
        if (!r.cfg) { out.push(method + ': ' + id + ', not described (' + r.error + ')'); return; }
        let lines;
        try { lines = describeIface(r.cfg).filter((l) => l.indexOf(method) >= 0); } catch (e) { lines = ['could not be printed: ' + errText(e)]; }
        out.push(method + ': ' + id + ' | service ' + hex(idsOf(r.cfg, '').service) + ' | instances: ' + ((instancesOf(r.cfg) || []).slice(0, 24).join(', ') || 'none listed') +
            (lines.length ? ' | ' + lines.join(' | ').slice(0, 900) : ''));
    });
    if (ids.length > 3) out.push(method + ': and ' + (ids.length - 3) + ' more (' + ids.slice(3, 9).join(', ') + ')');
    this.withM[method] = out;
    return out;
};
/* The instance to use of a description: the one measured on iDrive 7 ('1'; the player's from conf) where the
 * description has it or lists none. Else, for CommandControl, the only one there is; for the player (unless
 * audio.json names one) the only one named like the generic OAP media player. Else an error naming those it has. */
Audio.prototype.instance = function (kind, cfg, conf) {
    const insts = instancesOf(cfg), want = kind === 'cc' ? '1' : conf.inst;
    if (!insts || !insts.length || insts.indexOf(want) >= 0) return want;
    const name = kind === 'cc' ? 'CommandControl' : 'MediaPlayer';
    let pick = null;
    if (kind === 'cc') pick = insts.length === 1 ? insts[0] : null;
    else if (!conf.set.instance) {
        const one = (re) => { const l = insts.filter((n) => re.test(n)); return l.length === 1 ? l[0] : null; };
        pick = one(/oap.?generic.?media/i) || one(/generic.?media|oap/i);
    }
    if (pick === null) {
        const e = new Error(name + ' has no instance ' + want + ' (it has ' + insts.join(', ') + (kind === 'mp' ? '; set "instance" in ' + this.opts.audioConf : '') + ')');
        e.short = 'the car\'s ' + name + ' has no instance ' + want;
        throw e;
    }
    this.note(name + ' has no instance ' + want + ' on this head unit: using ' + pick + ' (it has ' + insts.join(', ') + ')');
    return pick;
};
// state/audio.json (optional, written by hand): {"sourceID": n, "sinkID": n, "instance": "..."} for a head unit whose
// audio route differs from iDrive 7's. Read at each init (a fix needs only a restart of the service).
Audio.prototype.conf = function () {
    let c = {};
    try { c = JSON.parse(fs.readFileSync(this.opts.audioConf, 'utf8')) || {}; } catch (e) { /* none: the defaults */ }
    const id = (v, d) => (Number.isInteger(v) && v > 0 && v < 65536 ? v : d);
    return { src: id(c.sourceID, SOURCE_ID), sink: id(c.sinkID, SINK_ID), inst: typeof c.instance === 'string' && c.instance ? c.instance : MEDIA_INSTANCE, set: c };
};
Audio.prototype.binding = function () {
    if (!this.someip) {
        const s = this.opts.someip;
        this.someip = typeof s === 'string' ? require(s) : s;
        this.diag.binding = typeof s === 'string' ? s : 'given';
    }
    return this.someip;
};
/* The proxy of an instance of the interface a description (file) describes, built and started: from a fresh tick (as
 * BMW's SDK calls the binding), once - a try that ran out of time (ms, else stageMs) is joined by the next one, a
 * failed one is made again. */
Audio.prototype.proxy = function (name, cfg, inst, file, ms) {
    const k = name + '|' + (file || '') + '|' + inst;
    if (!this.building[k]) {
        const someip = this.binding();
        const p = new Promise((resolve, reject) => setImmediate(() => {
            Promise.resolve().then(() => someip.buildProxy(cfg, inst)).then((px) => Promise.resolve(px.init()).then(() => px)).then(resolve, reject);
        }));
        this.building[k] = p;
        p.catch(() => { if (this.building[k] === p) delete this.building[k]; });
    }
    return withTimeout(this.building[k], ms || this.opts.stageMs || 8000, 'starting the ' + name + ' proxy').catch((e) => {
        if (/timed out$/.test(errText(e))) e.short = 'the car\'s ' + name + ' does not start';
        throw e;
    });
};
Audio.prototype.init = async function () {
    if (this.cc && this.mp) return;
    const d = this.diag;
    d.tries++;
    try {
        await this.bringUp();
    } catch (e) {
        d.error = errText(e);
        d.short = e && e.short || null;
        throw e;
    }
};
Audio.prototype.bringUp = async function () {
    const d = this.diag;
    d.stage = 'loading the SOME/IP binding';
    this.binding();
    const conf = this.conf();
    this.src = conf.src;
    this.sink = conf.sink;
    // both descriptions before either proxy: the Diagnostics page then has both, whichever is missing
    const found = {};
    let failed = null;
    [['cc', 'CommandControl', CC_NEEDS], ['mp', 'MediaPlayer', MP_NEEDS]].forEach((k) => {
        try {
            const f = this.describe(k[0], k[0] === 'cc' ? '1' : conf.inst);
            // a head unit whose description has no such instance (another firmware): say which it has instead of hanging
            const has = offered(f.cfg);
            d[k[0]] = { file: f.file, instances: instancesOf(f.cfg), instance: null, available: null, error: null,
                lacks: has ? k[2].filter((n) => has.indexOf(n) < 0) : null };
            d[k[0]].instance = f.inst = this.instance(k[0], f.cfg, conf);
            found[k[0]] = f;
        } catch (e) {
            d[k[0]] = Object.assign(d[k[0]] && d[k[0]].file ? d[k[0]] : { file: null, instances: null, instance: null, available: null, lacks: null },
                { error: errText(e), generator: e.generator || null });
            if (!failed) { failed = e; d.stage = 'finding the ' + k[1] + ' description'; }
        }
    });
    if (failed) throw failed;
    d.stage = 'starting the CommandControl proxy';
    const cc = this.px.cc = await this.proxy('CommandControl', found.cc.cfg, found.cc.inst, found.cc.file);
    d.stage = 'starting the MediaPlayer proxy';
    const mp = this.px.mp = await this.proxy('MediaPlayer', found.mp.cfg, found.mp.inst, found.mp.file);
    d.cc.ids = idsOf(found.cc.cfg, found.cc.inst);
    d.mp.ids = idsOf(found.mp.cfg, found.mp.inst);
    // the route, where the audio manager answers already (at boot it may not yet: start reads it once it does)
    d.cc.available = await this.answers(cc);
    d.mp.available = await this.answers(mp);
    if (d.cc.available) {
        d.stage = 'reading the audio manager\'s sources and sinks';
        await this.route(cc, conf);
    }
    this.cc = cc;
    this.mp = mp;
    this.used = { file: found.mp.file, cfg: found.mp.cfg, inst: found.mp.inst, px: mp };
    this.listen(mp);
    d.stage = 'the proxies are up';
};
/* The player's events to the daemon's handlers: heard of the player in use only (findPlayer may change it), each
 * player subscribed once. The last of each is kept for the Diagnostics page. */
Audio.prototype.listen = function (mp) {
    if (this.heard.indexOf(mp) >= 0) return;
    this.heard.push(mp);
    const d = this.diag, h = this.h;
    const safe = (k, fn) => (v) => {
        if (mp !== this.mp) return;
        d.events[k] = v;
        try { fn(v); } catch (e) { this.opts.log('someip handler: ' + (e && e.stack || e)); }
    };
    mp.subscribe({ name: 'playerState', onReceive: safe('state', h.state) });
    mp.subscribe({ name: 'currentItemTime', onReceive: safe('time', h.time) });
    mp.subscribe({ name: 'playbackErrorEvent', onReceive: safe('error', h.error) });
};
/* The players this head unit offers now: every instance of every description of the MediaPlayer it has (the one in
 * use first; the same service and instance under two descriptions asked once; at most 32) given a proxy and asked,
 * for up to waitMs. Kept for the Diagnostics page; returned with the proxies. */
Audio.prototype.probePlayers = async function (waitMs) {
    const seen = {}, list = [], u = this.used, want = this.conf().inst;
    const push = (c, inst) => {
        const ids = idsOf(c.cfg, inst);
        const k = ids.service !== null && ids.instance !== null ? ids.service + '|' + ids.instance : (c.app ? path.basename(c.file) : c.file) + '|' + inst;
        if (seen[k] || list.length >= 120) return;
        seen[k] = true;
        list.push({ file: c.file, cfg: c.cfg, inst: inst, ids: ids, px: null, available: null, error: null });
    };
    if (u) push(u, u.inst);
    this.candidates('mp').forEach((c) => (c.insts.length ? c.insts : [want]).forEach((i) => push(c, i)));
    for (const x of list) {
        try { x.px = await this.proxy('MediaPlayer', x.cfg, x.inst, x.file, 3000); } catch (e) { x.error = errText(e); }
    }
    const end = Date.now() + waitMs;
    for (;;) {
        for (const x of list) if (x.px && !x.available) x.available = await this.answers(x.px);
        if (Date.now() >= end || list.every((x) => !x.px || x.available)) break;
        await sleep(200);
    }
    this.diag.players = list.map((x) => ({ file: x.file, inst: x.inst, ids: x.ids, available: x.available, error: x.error }));
    return list;
};
/* The player to play with, looked for when the one in use is not offered (or is not the measured one): of those the
 * car offers now, the instance wanted (audio.json's, else iDrive 7's) under whichever description; else the one in
 * use; else, unless audio.json names the instance, the only instance named like the generic OAP media player. A
 * change is logged, and the audio source named like the new instance goes with it where the audio manager lists
 * one. True when the player in use answers afterwards. */
Audio.prototype.findPlayer = async function (waitMs) {
    const conf = this.conf(), u = this.used;
    const up = (await this.probePlayers(waitMs)).filter((x) => x.available);
    let pick = up.filter((x) => x.inst === conf.inst)[0] || up.filter((x) => x.px === u.px)[0];
    if (!pick && !conf.set.instance) {
        const one = (re) => {
            const names = up.map((x) => x.inst).filter((n, i, l) => re.test(n) && l.indexOf(n) === i);
            return names.length === 1 ? up.filter((x) => x.inst === names[0])[0] : null;
        };
        pick = one(/oap.?generic.?media/i) || one(/generic.?media|oap/i);
    }
    if (!pick) return false;
    if (pick.px === u.px) return true;
    const d = this.diag, has = offered(pick.cfg);
    this.used = { file: pick.file, cfg: pick.cfg, inst: pick.inst, px: pick.px };
    this.mp = this.px.mp = pick.px;
    this.listen(pick.px);
    d.mp = { file: pick.file, instances: instancesOf(pick.cfg), instance: pick.inst, available: true, error: null, ids: pick.ids,
        lacks: has ? MP_NEEDS.filter((n) => has.indexOf(n) < 0) : null };
    this.note('the MediaPlayer "' + u.inst + '" is not offered on this head unit: using "' + pick.inst + '"' + (pick.file !== u.file ? ' of ' + pick.file : ''));
    // its source: the configured one for the measured instance (route), else the one named like the instance
    this.src = conf.src;
    await this.route(this.cc, conf);
    const l = this.listed;
    if (!conf.set.sourceID && pick.inst !== conf.inst && l && l.sources) {
        const norm = (v) => String(v).toLowerCase().replace(/[^a-z0-9]/g, '');
        const hit = l.sources.filter((x) => norm(l.name(x)) === norm(pick.inst) && l.idOf(x, 'sourceID') !== null);
        if (hit.length === 1 && l.idOf(hit[0], 'sourceID') !== this.src) {
            this.src = l.idOf(hit[0], 'sourceID');
            this.srcListed = true;
            this.note('audio source ' + this.src + ' (' + l.name(hit[0]) + ') goes with the MediaPlayer "' + pick.inst + '"');
        }
    }
    return true;
};
/* iDrive 8's app manager has, of the players, only the description of a DynamicMediaPlayer (and none of the
 * MediaPlayer): what it is, for the Diagnostics page - the description found (MainApp's folders, then the apps'),
 * each of its instances (at most 8) given a proxy and asked, and its fields read from the first that answers
 * (reads only, 6 s in all). Nothing is called on it. */
Audio.prototype.dynamic = async function (ask) {
    if (!this.dyn) {
        this.dyn = { file: null };
        const dirs = (this.opts.srcGen ? [this.opts.srcGen] : this.opts.srcGens || SRC_GENS).concat(this.appDirs());
        for (const dir of dirs) {
            let names = [];
            try { names = fs.readdirSync(dir); } catch (e) { continue; }
            const n = names.filter((x) => /dynamicmediaplayer\w*\.json$/i.test(x)).sort()[0];
            const cfg = n ? readJsonCapped(path.join(dir, n), MAX_IFACE_JSON) : null;
            if (cfg && typeof cfg === 'object') { this.dyn = { file: path.join(dir, n), cfg: cfg }; break; }
        }
    }
    const y = this.dyn, out = { file: y.file, insts: [], values: {}, service: null };
    if (y.file) {
        const names = [];
        ['fields', 'attributes'].forEach((k) => {
            const v = y.cfg[k];
            if (v && typeof v === 'object') (Array.isArray(v) ? v.map((x) => String(x && typeof x === 'object' ? x.name : x)) : Object.keys(v)).forEach((x) => names.push(x));
        });
        const end = Date.now() + 6000;
        let read = false;
        out.service = idsOf(y.cfg, '').service;
        for (const inst of (instancesOf(y.cfg) || []).slice(0, 8)) {
            const x = { name: inst, id: idsOf(y.cfg, inst).instance, available: null, error: null };
            out.insts.push(x);
            // (the description is read; the car is asked only for the page, and then of its first instance: one proxy, reads)
            if (!this.opts.probe && !(ask && out.insts.length === 1)) continue;
            let px = null;
            try { px = await this.proxy('DynamicMediaPlayer', y.cfg, inst, y.file, 3000); } catch (e) { x.error = errText(e); }
            if (px) x.available = await this.answers(px);
            if (!px || !x.available || read) continue;
            read = true;
            for (const f of names.slice(0, 16)) {
                if (Date.now() > end) { out.values[f] = '(not asked: out of time)'; continue; }
                try {
                    const v = await withTimeout(Promise.resolve().then(() => px.getValue(f, 1500)), 2000, f);
                    out.values[f] = String(JSON.stringify(v)).slice(0, 300);
                } catch (e) { out.values[f] = '(' + errText(e).slice(0, 70) + ')'; }
            }
        }
    }
    this.diag.dyn = out;
};
/* At the start: the player in use given playerWaitMs to answer; when it does not, one that does is looked for
 * (findPlayer). Never an error: a play says what is missing. */
Audio.prototype.settlePlayer = async function () {
    const ms = (v, dflt) => (v === undefined ? dflt : v);
    try {
        const end = Date.now() + ms(this.opts.playerWaitMs, 3000);
        let up = await this.answers(this.mp);
        while (!up && Date.now() < end) { await sleep(200); up = await this.answers(this.mp); }
        this.diag.mp.available = up;
        if (!up && this.opts.probe) this.diag.mp.available = await this.findPlayer(ms(this.opts.probeMs, 3000));
        // (the dynamic player's proxy is made now: a proxy answers only a moment after it is made)
        if (!this.diag.mp.available) await this.dynamic(this.opts.dynamic !== false);
    } catch (e) { this.note('looking for the media player failed: ' + errText(e)); }
};
/* The whole start, which the daemon repeats until it succeeds (Daemon.start): the proxies, the audio manager
 * answering, its lists read (the route), the connections a killed daemon left. */
Audio.prototype.start = async function () {
    const d = this.diag;
    if (this.cc && this.mp) d.tries++;       // (init counts the tries that still have the proxies to start)
    try {
        await this.init();
        d.stage = 'waiting for the audio manager (CommandControl) to answer';
        await this.waitAvailable();
        if (!d.sources && !d.sinks) {
            d.stage = 'reading the audio manager\'s sources and sinks';
            await this.route(this.cc, this.conf());
        }
        d.stage = 'looking for the media player';
        await this.settlePlayer();
        d.stage = 'looking for connections an earlier run left';
        const n = await this.dropLeftovers();
        d.ready = true; d.error = null; d.short = null; d.stage = 'ready';
        return n;
    } catch (e) {
        d.error = errText(e);
        d.short = e && e.short || null;
        throw e;
    }
};
/* One line for the app's player when a play finds the audio not started (the Diagnostics page has the rest). */
Audio.prototype.why = function () {
    const d = this.diag;
    return 'the car\'s audio is not ready - ' + (d.short || d.error || d.stage) + ' (Settings > Diagnostics)';
};
/* The proxy the audio manager's sources and sinks are read from: cc, or - where its description lacks those lists
 * (iDrive 8's MainApp keeps a trimmed one) - one more proxy of the same instance, from the description the app
 * manager's generator makes of the unit's catalog. Made once; cc when it cannot be. */
Audio.prototype.listsFrom = async function (cc) {
    const d = this.diag;
    if (!this.opts.probe || !d.cc || !d.cc.lacks || d.cc.lacks.indexOf('listOfMainSources') < 0) return cc;
    if (this.ccLists === undefined) {
        this.ccLists = null;
        try {
            const made = this.generate(CC_ID), has = made.cfg ? offered(made.cfg) : null;
            if (!made.cfg) this.note('the audio manager\'s sources and sinks cannot be read: its description lacks them and none could be made (' + made.error + ')');
            else if (has && has.indexOf('listOfMainSources') < 0) this.note('the audio manager\'s sources and sinks cannot be read: the description made of the catalog lacks them too');
            else {
                const insts = instancesOf(made.cfg);
                this.ccLists = await this.proxy('CommandControl', made.cfg, insts && insts.length && insts.indexOf(d.cc.instance) < 0 ? insts[0] : d.cc.instance, made.from);
            }
        } catch (e) { this.note('the audio manager\'s sources and sinks cannot be read: ' + errText(e)); }
    }
    return this.ccLists || cc;
};
/* The audio manager's lists (each read given 4 s; null: it gave none), kept as text for the log and the Diagnostics page. */
Audio.prototype.lists = async function (cc) {
    const d = this.diag;
    const from = await this.listsFrom(cc);
    const list = async (attr) => {
        const px = attr === 'listOfMainConnections' ? cc : from;
        try {
            const v = await withTimeout(Promise.resolve().then(() => px.getValue(attr, 4000)), 4500, attr);
            if (!Array.isArray(v)) why[attr] = 'it answered ' + (v === null ? 'null' : typeof v);
            return Array.isArray(v) ? v : null;
        } catch (e) { why[attr] = errText(e).slice(0, 90); return null; }
    };
    const why = d.listWhy = {};
    const name = (x) => String(x && (x.name || x.sourceName || x.sinkName) || '');
    const idOf = (x, k) => (x && typeof x[k] === 'number' ? x[k] : null);
    const fmt = (l, k) => (l ? l.map((x) => idOf(x, k) + (name(x) ? ':' + name(x) : '')).join(' ') : null);
    const sources = await list('listOfMainSources'), sinks = await list('listOfMainSinks'), conns = await list('listOfMainConnections');
    d.sources = fmt(sources, 'sourceID');
    d.sinks = fmt(sinks, 'sinkID');
    d.conns = conns ? conns.map((c) => idOf(c, 'mainConnectionID') + ':' + idOf(c, 'sourceID') + '>' + idOf(c, 'sinkID')).join(' ') : null;
    this.srcListed = sources && sources.length ? sources.some((x) => idOf(x, 'sourceID') === this.src) : null;
    this.sinkListed = sinks && sinks.length ? sinks.some((x) => idOf(x, 'sinkID') === this.sink) : null;
    this.listed = { sources: sources, sinks: sinks, conns: conns, name: name, idOf: idOf };
    return this.listed;
};
// The audio manager's sources and sinks, logged (what a head unit other than the measured iDrive 7 has), and the
// route checked against them. The source: when the one configured is not listed but exactly one source named like the
// media player's generic OAP source is, that one is used. The sink: when the one configured is not listed, the only
// sink there is, or the only one the head unit's own connections use (where its sound plays now), is used - a play
// would fail on an unknown sink anyway; among several nothing is picked (state/audio.json sets it). Lists the head
// unit cannot give change nothing.
Audio.prototype.route = async function (cc, conf) {
    const l = await this.lists(cc), d = this.diag;
    const said = 'audio sources ' + (d.sources === null ? 'not readable' : d.sources) + '; sinks ' + (d.sinks === null ? 'not readable' : d.sinks) +
        '; using source ' + this.src + ', sink ' + this.sink + (Object.keys(conf.set).length ? ' (audio.json)' : '');
    if (this.routeLogged !== said) {
        this.routeLogged = said;
        this.opts.log(said);
    }
    if (!conf.set.sourceID && this.srcListed === false) {
        const one = (re) => { const f = l.sources.filter((x) => re.test(l.name(x)) && l.idOf(x, 'sourceID') !== null); return f.length === 1 ? f[0] : null; };
        const named = one(/oap.?generic.?media/i);
        if (named) {
            this.src = l.idOf(named, 'sourceID');
            this.srcListed = true;
            this.note('source ' + SOURCE_ID + ' is not on this head unit: using ' + this.src + ' (' + l.name(named) + ')');
        } else this.note('source ' + this.src + ' is not listed on this head unit; set "sourceID" in ' + this.opts.audioConf);
    }
    if (!conf.set.sinkID && this.sinkListed === false) {
        const ids = l.sinks.map((x) => l.idOf(x, 'sinkID')).filter((v) => v !== null);
        const used = (l.conns || []).map((c) => l.idOf(c, 'sinkID')).filter((v, i, a) => v !== null && ids.indexOf(v) >= 0 && a.indexOf(v) === i);
        const pick = ids.length === 1 ? ids[0] : used.length === 1 ? used[0] : null;
        if (pick !== null) {
            const nm = l.name(l.sinks.filter((x) => l.idOf(x, 'sinkID') === pick)[0]);
            this.sink = pick;
            this.sinkListed = true;
            this.note('sink ' + SINK_ID + ' is not on this head unit: using ' + pick + (nm ? ' (' + nm + ')' : '') + ', ' +
                (ids.length === 1 ? 'the only sink' : 'the sink its own connections use'));
        } else this.note('sink ' + this.sink + ' is not listed on this head unit; set "sinkID" in ' + this.opts.audioConf);
    }
};
/* A proxy's service is offered now: true, false, or null when the binding does not say within 2 s. */
Audio.prototype.answers = async function (px) {
    try { return !!(await withTimeout(Promise.resolve().then(() => px.isAvailable()), 2000, 'isAvailable')); } catch (e) { return null; }
};
/* For the Diagnostics page: what the car says now (the proxies that are up asked). */
Audio.prototype.refresh = async function () {
    const d = this.diag;
    if (this.px.cc && d.cc) d.cc.available = await this.answers(this.px.cc);
    if (this.px.mp && d.mp) d.mp.available = await this.answers(this.px.mp);
    if (this.px.cc && d.cc && d.cc.available) await this.lists(this.px.cc);
    if (this.dyn) { try { await this.dynamic(d.ready); } catch (e) { this.note('the DynamicMediaPlayer could not be asked: ' + errText(e)); } }
};
Audio.prototype.waitAvailable = async function () {
    const end = Date.now() + this.opts.availWaitMs;
    while (!(await this.cc.isAvailable())) {
        if (Date.now() > end) {
            const e = new Error('CommandControl not available');
            e.short = 'the car\'s audio manager (CommandControl) does not answer';
            throw e;
        }
        await sleep(100);
    }
};
// At start: a connection from our source left by a killed daemon would hold the sink.
Audio.prototype.dropLeftovers = async function () {
    await this.waitAvailable();
    const list = await this.cc.getValue('listOfMainConnections');
    const ours = (Array.isArray(list) ? list : []).filter((c) => c && c.sourceID === this.src);
    for (const c of ours) {
        const r = await this.cc.callMethod('disconnect', { mainConnectionID: c.mainConnectionID }, 5000).catch((e) => String(e));
        this.opts.log('leftover connection ' + c.mainConnectionID + ' disconnect ' + JSON.stringify(r));
    }
    return ours.length;
};
// release() waits for a play in flight, so a stop during connect/playFile still finds connId
Audio.prototype.play = function (file) {
    const p = this.playNow(file);
    this.pending = p.catch(() => {});
    return p;
};
Audio.prototype.playNow = async function (file) {
    await this.init();
    await this.waitAvailable();
    // (what the car answered is kept for the Diagnostics page)
    const play = this.diag.play = { file: path.basename(file), route: null, player: null, waited: 0, connect: null, playFile: null, error: null };
    // a rejection that is no Error (the binding's own) becomes one that says which call it was
    const call = (px, what, m, a) => Promise.resolve().then(() => px.callMethod(m, a, 5000))
        .catch((e) => { throw e instanceof Error && e.message ? e : new Error(what + ' failed: ' + errText(e)); });
    const ms = (v, dflt) => (v === undefined ? dflt : v);
    try {
        // the player: the measured one where the car offers it, else one it does offer (a short look: the proxies are up)
        if (this.opts.probe && (!(await this.answers(this.mp)) || (this.used && this.used.inst !== this.conf().inst))) {
            try { await this.findPlayer(ms(this.opts.probeAgainMs, 500)); } catch (e) { this.note('looking for the media player failed: ' + errText(e)); }
        }
        play.player = await this.answers(this.mp);
        // iDrive 8: no such player - every other way to sound is tried until one plays (sound.js)
        if (!play.player && this.opts.sound !== false) {
            if (!this.dyn) { try { await this.dynamic(false); } catch (e) { this.note('the DynamicMediaPlayer could not be looked for: ' + errText(e)); } }
            if (((this.dyn && this.dyn.file) || this.opts.id8) && this.snd().any()) {
                play.route = 'found by trying (see "Sound on this car")';
                play.snd = true;
                await this.snd().play(file, this.playInfo || {});
                this.connId = 'snd';
                return;
            }
        }
        // a route the audio manager's lists did not settle at the start: looked at again
        if (this.srcListed === false || this.sinkListed === false) await this.route(this.cc, this.conf());
        play.route = this.src + '>' + this.sink;
        const r = await call(this.cc, 'audio connect', 'connect', { sourceID: this.src, sinkID: this.sink });
        play.connect = JSON.stringify(r);
        this.opts.log('connect ' + JSON.stringify(r));
        if (!r || (r.amError !== 'E_OK' && r.amError !== 'E_ALREADY_EXISTS')) throw new Error('audio connect: ' + (r && r.amError));
        this.connId = r.mainConnectionID;
        if (this.connId === undefined || this.connId === null) this.connId = -1; // id unknown: release sweeps by source
        // a player the head unit starts with its source: given a moment once the source is connected
        if (play.player === false) {
            const t0 = Date.now(), end = t0 + ms(this.opts.playerAfterMs, 4000);
            while (Date.now() < end && !(play.player = await this.answers(this.mp))) await sleep(200);
            play.waited = Date.now() - t0;
        }
        const p = await call(this.mp, 'playFile', 'playFile', { path: file, languageCode: 7695972 });
        play.playFile = JSON.stringify(p);
        this.opts.log('playFile ' + JSON.stringify(p));
        if (!p || p.EntError !== 'OK') throw new Error('playFile: ' + (p && p.EntError));
    } catch (e) {
        play.error = errText(e);
        // the player not offered on this head unit: that is what the driver is told, whatever the call answered
        if (play.snd) { /* its own words */ } else if (play.player === false && play.connect && !play.playFile) {
            e.message = 'the car does not offer the media player "' + (this.used && this.used.inst) + '" on this head unit (Settings > Diagnostics)';
            play.error += ' | the player does not answer';
        }
        throw e;
    }
};
/* A head unit that does not offer iDrive 7's OapGenericMedia player (iDrive 8): the play goes to sound.js, which
 * works through every way to sound it knows - the car's DynamicMediaPlayer asked as BMW's own code asks it, then the
 * service's own player on the car's audio router - until one plays, and keeps that one. */
/* Whether what plays now keeps its place while stopped and goes on there at PLAY (the service's own player does;
 * BMW's players, stopped, must be started anew). */
Audio.prototype.holds = function () { return this.connId === 'snd' && !!this.sound && this.sound.holds(); };
Audio.prototype.snd = function () {
    if (!this.sound) this.sound = new (require('./sound.js').Sound)(this);
    return this.sound;
};
// playFile again on the live connection: after a STOP the player needs the file, not PLAY
Audio.prototype.replay = function (file, ms) {
    if (this.connId === 'snd') {
        const q = this.sound.replay(file, ms);
        this.pending = q.catch(() => {});
        return q;
    }
    const p = this.mp.callMethod('playFile', { path: file, languageCode: 7695972 }, 5000).then((r) => {
        this.opts.log('replay ' + JSON.stringify(r));
        if (!r || r.EntError !== 'OK') throw new Error('playFile: ' + (r && r.EntError));
    });
    this.pending = p.catch(() => {}); // release() waits for it, as for play()
    return p;
};
Audio.prototype.button = function (b) {
    if (this.connId === 'snd') return this.sound.button(b);
    if (!this.mp) return Promise.resolve();
    return this.mp.callMethod('sendButtonEvent', { button: b, action: 'PRESS' }, 3000)
        .catch((e) => this.opts.log(b + ' failed: ' + e));
};
// setTime(0) is ignored by the car's player (seen on the car: back to the start, the sound plays on where it was and
// the picture follows it back a second later), so the start is asked as 1 ms
Audio.prototype.seek = function (ms) {
    if (this.connId === 'snd') return this.sound.seek(ms).catch((e) => this.opts.log('seek failed: ' + errText(e)));
    if (!this.mp) return Promise.resolve();
    return this.mp.callMethod('setTime', { newTimeElapsed: Math.max(1, Math.round(ms)) }, 3000).catch((e) => this.opts.log('setTime failed: ' + e));
};
// Every exit path ends here. Safe to call twice.
Audio.prototype.release = async function () {
    if (this.sound) this.sound.cancel();       // (a search for the way to sound in flight ends at its next step)
    if (this.pending) await this.pending;
    if (this.releasing) await this.releasing;   // one under way (a paused player that plays on): its disconnect first
    if (this.connId === null) return;
    const id = this.connId;
    if (id === 'snd') {
        this.connId = null;
        await this.sound.release();
        return;
    }
    this.connId = null;
    const p = this.releasing = this.disconnect(id);
    try { await p; } finally { if (this.releasing === p) this.releasing = null; }
};
Audio.prototype.disconnect = async function (id) {
    await this.button('STOP');
    try {
        if (id === -1) throw new Error('no connection id');
        this.opts.log('disconnect ' + JSON.stringify(await this.cc.callMethod('disconnect', { mainConnectionID: id }, 5000)));
    } catch (e) {
        this.opts.log('disconnect failed: ' + e + '; sweeping source ' + this.src);
        await this.dropLeftovers().catch((e2) => this.opts.log('sweep failed: ' + e2));
    }
};


// BeeMTube2's defaults for what this class and sound.js read (jap-ridetube-d 8.0.0's ytd.js), with Kino's names and
// folders. The daemon's own opts go over them (audio8/index.js); ALSA (sound.js's DirectRoute: ytaud + ytalsa.py) is
// off until it is built and needed - the cars known play through the dynamic player.
const MAINAPPS = [{ root: '/usr/lib/oap-mainapp', hmi: 'HmiMain3D' }, { root: '/usr/lib/oap-mainapp21', hmi: 'Hmi8' }];
const DEFAULTS = {
    availWaitMs: 5000,
    stageMs: 8000,
    catalogs: ['/etc/oap/someip/someip-interfaces.json'],
    probe: false,           // only the proxies a play needs: probing made a car's Store apps go missing (BeeMTube2 0.4.4)
    // on iDrive 8 nothing is asked of the car until the head unit has been up this long (BeeMTube2 0.4.6: a car's
    // Store apps went missing at some starts otherwise); audio8/index.js waits for it
    settleS: 150,
    appFloorS: 30,              // ... but with Kino's app up (audio8/index.js appSeen), from 30 s after the unit's start
    uptimeFile: '/proc/uptime',
    codeScan: false,
    codeHomes: ['oap_12209'],   // the BMW app whose player code sdkread.js reads first
    dynamic: true,
    dynClientId: 'kn_kino8',
    dynClientName: 'Kino',     // shown by the car as the source, perhaps (BeeMTube2: 'RideTube')
    appRe: /^kn_kino/,          // our app on the car (oap_<n>/source/package.json's name): its logging id makes the item's id
    dynHeartbeatTimer: 10000,
    dynHeartbeatMs: 1500,
    id8: true,
    direct: false,
    dynBudgetMs: 150000,
    dynNextMs: 60000,
    runDir: '/run/kn-kino-d/media',
    playerWaitMs: 3000,
    probeMs: 3000,
    playerAfterMs: 4000,
    generators: MAINAPPS.reduce(function (l, m) {
        return l.concat([path.join(m.root, 'src', 'AppManagement', 'AppManagement.js'), path.join(m.root, 'src', 'AppManagement', 'AppManagement.bundle.js')]);
    }, [])
};

module.exports = { Audio: Audio, DEFAULTS: DEFAULTS, errText: errText, withTimeout: withTimeout, sleep: sleep };
