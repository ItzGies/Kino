'use strict';
// SPDX-License-Identifier: GPL-3.0-or-later
// kn-kino-d: the iDrive 7 sound (BMW MediaPlayer over SOME/IP, the OapGenericMedia instance). Moved out of ytd.js
// unchanged in 0.1.9 so that the daemon can pick the car's sound at start: iDrive 7 here, iDrive 8 in its own module
// (docs/IDRIVE8.md). The daemon needs from a sound module: Audio(opts, {time, state, error}) with descriptions(),
// sources(), why(e), init(), dropLeftovers(), play(file), replay(file), button(b), seek(ms), release(), preList, diag,
// unsupported; and someipGen for `ytd.js --someip-gen`. Node 8: no ?. / ?? / catch without binding.
const fs = require('fs');
const path = require('path');
const cp = require('child_process');

const SOURCE_ID = 1046, SINK_ID = 1024;
const sleep = (ms) => new Promise((r) => { setTimeout(r, ms); });
const lines = (f) => { try { return fs.readFileSync(f, 'utf8').split('\n'); } catch (e) { return []; } };
const readJson = (f) => { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch (e) { return null; } };
function mkdirp(p) {
    if (fs.existsSync(p)) return;
    mkdirp(path.dirname(p));
    fs.mkdirSync(p, 0o755);
}

// ---------------------------------------------------------------- audio: BMW MediaPlayer
// The player's own reading of the item playing (currentItemMetadata: newer firmware's MediaPlayer has it, read-only;
// the older OAP one has only playFile/setTime). Logged, to see whether it found the tags ytfetch writes into the
// file - what the cluster and the media screen show. Keys come as names or as their numbers. Text values are logged
// as their length only: titles and channels must not reach the log a report sends (redactLog matches them whole).
const META_KEYS = { 3: 'TITLE', 5: 'ARTIST', 7: 'ALBUM', 17: 'COVER_FILE', 44: 'LENGTH' };
function metadataLine(v) {
    const out = [];
    (Array.isArray(v) ? v : []).forEach((e) => {
        const k = e && (typeof e.key === 'number' ? META_KEYS[e.key] : e.key);
        if (!k || ['TITLE', 'ARTIST', 'ALBUM', 'COVER_FILE', 'LENGTH'].indexOf(k) < 0) return;
        const x = (e.value && typeof e.value === 'object') ? e.value : { v: e.value };
        const val = x.stringValue !== undefined ? x.stringValue : x.numeric !== undefined ? x.numeric : Object.keys(x).map((n) => x[n])[0];
        out.push(k + (typeof val === 'string' ? '(' + val.length + ' chars)' : '=' + String(val)));
    });
    return out.length ? out.join(' ') : 'no title, artist, album or cover';
}
// The two SOME/IP services' descriptions (the JSON someip.buildProxy takes). Per service, the first source that has it:
// 1. 'MainApp': MainApp's src-gen, made from MainApp's own manifest when MainApp was built (2021 MainApps list neither
//    service: their src-gen has no such file);
// 2. 'catalog': made at start from the unit's catalog (/etc/oap/someip/someip-interfaces.json) by the firmware's own
//    generator, the way MainApp's installer makes an app's someipInterfaces/ (kit/tools/oapgen/gen.js loads it; in a
//    child, ytd.js --someip-gen: the catalog is 5 MB of JSON). The catalog is searched by service id, its name may differ;
// 3. 'built-in': BUILTIN below.
const IFACES = [
    { key: 'CommandControl', id: 'org.genivi.am.commandinterface.CommandControl', serviceId: 0xB020, inst: '1',
        proxy: { instances: '1', attributes: { listOfMainConnections: 'rs' }, methods: ['connect', 'disconnect'] },
        uses: { methods: ['connect', 'disconnect'], fields: ['listOfMainConnections'], events: [] } },
    { key: 'MediaPlayer', id: 'de.bmw.infotainment.entertainment.mediaplayer.MediaPlayer', serviceId: 0xB042, inst: 'OapGenericMedia', proxy: '*',
        uses: { methods: ['sendButtonEvent', 'playFile', 'setTime'], fields: ['playerState', 'currentItemTime'], events: ['playbackErrorEvent'] } }
];
// what a description lacks of our instance and of what this file calls, subscribes to or reads ([]: usable)
function lacking(d, i) {
    if (!d || typeof d !== 'object') return ['everything'];
    const out = d.instances && typeof d.instances[i.inst] === 'number' ? [] : ['instance ' + i.inst];
    Object.keys(i.uses).forEach((kind) => i.uses[kind].forEach((n) => { if (!(d[kind] && d[kind][n])) out.push(n); }));
    return out;
}
const usable = (d, i) => lacking(d, i).length === 0;
// Last resort, used only when MainApp's src-gen and the catalog both lack a service: our own minimal description of the
// two services as our P18_23w44 unit (MainApp 8.3.2) has them, limited to what this file uses (the enums it decodes in
// full, the button enum to the three it sends). Ids, versions or instances may differ on other firmware: then the
// service never answers, and Audio.why says the car does not offer it.
const seqEnum = (names) => ({ t: 'Enum', w: 1, e: names.split(' ').reduce((o, n, i) => { o[n] = i; return o; }, {}) });
const named = (n, t) => Object.assign({ n: n }, t);
const struct = function () { return { t: 'Struct', e: Array.prototype.slice.call(arguments) }; };
const u16 = (n) => ({ n: n, t: 'UInt16' }), u32 = (n) => ({ n: n, t: 'UInt32' });
function builtin(key) {
    const amError = () => named('amError', seqEnum('E_OK E_UNKNOWN E_OUT_OF_RANGE E_NOT_USED E_DATABASE_ERROR E_ALREADY_EXISTS E_NO_CHANGE E_NOT_POSSIBLE E_NON_EXISTENT E_ABORTED E_WRONG_FORMAT E_MAX'));
    const ent = () => struct(named('EntError', seqEnum('OK GENERAL_ERROR BAD_ARGUMENT NOT_SUPPORTED NOT_AVAILABLE DESTINATION_FULL NOT_BOOKMARKABLE NOT_ENOUGH_SIMILAR_MUSIC METADATA_PROVIDER_OUT_OF_DATE MAX_NUMBER_DOWNLOADS_REACHED')));
    const rel = (o) => Object.assign(o, { reliable: true });
    if (key === 'CommandControl') {
        return { name: 'CommandControl', serviceId: 0xB020, version: { major: 1, minor: 1 }, instances: { 1: 1 },
            methods: {
                connect: { id: 1, schema: struct(u16('sourceID'), u16('sinkID')), retSchema: struct(u16('mainConnectionID'), amError()) },
                disconnect: { id: 2, schema: struct(u16('mainConnectionID')), retSchema: struct(amError()) }
            },
            fields: { listOfMainConnections: { schema: { n: 'am_MainConnection_L', t: 'ArrayD', nl: 0, xl: 100,
                e: struct(u16('mainConnectionID'), u16('sourceID'), u16('sinkID'), { n: 'delay', t: 'Int16' },
                    named('connectionState', seqEnum('CS_UNKNOWN CS_CONNECTING CS_CONNECTED CS_DISCONNECTING CS_DISCONNECTED CS_SUSPENDED CS_MAX'))) },
            getter: { id: 22 }, event: { id: 32769, groups: [1] } } },
            events: {},
            eventGroups: { fields: { 32769: [1] }, events: {} } };
    }
    return { name: 'MediaPlayer', serviceId: 0xB042, version: { major: 2, minor: 0 }, instances: { OapGenericMedia: 40 },
        methods: {
            sendButtonEvent: rel({ id: 257, schema: struct(named('button', { t: 'Enum', w: 1, e: { PLAY: 0, PAUSE: 1, STOP: 2 } }), named('action', seqEnum('PRESS RELEASE'))), retSchema: ent() }),
            playFile: rel({ id: 258, schema: struct({ n: 'path', t: 'Utf16D', bo: true }, u32('languageCode')), retSchema: ent() }),
            setTime: rel({ id: 264, schema: struct(u32('newTimeElapsed')), retSchema: ent() })
        },
        fields: {
            playerState: { schema: seqEnum('PLAYER_STATE_UNKNOWN PLAYER_STATE_PLAY PLAYER_STATE_STOP PLAYER_STATE_PAUSE PLAYER_STATE_FAST_FORWARD PLAYER_STATE_FAST_BACKWARD'),
                getter: rel({ id: 1 }), event: rel({ id: 32769, groups: [1] }) },
            currentItemTime: { schema: struct(u32('elapsed'), u32('total')), getter: rel({ id: 15 }), event: rel({ id: 32783, groups: [1] }) }
        },
        events: { playbackErrorEvent: rel({ id: 33025, groups: [101],
            schema: struct(named('event', seqEnum('NO_ERROR ITEM_UNPLAYABLE ITEM_CORRUPTED ITEM_CHANGE_DELAYED ITEM_NO_DATA NO_NETWORK DRM PLAYLIST_EMPTY ITEM_BUFFER_UNDERRUN'))) }) },
        eventGroups: { fields: { 32769: [1], 32783: [1] }, events: { 33025: [101] } } };
}
// os-release's VERSION ("P18_23w44.2-1-3"), for the line saying this car's software lacks the services
function osVersion(etcDir) {
    const m = /^VERSION="?([\w.-]{1,40})"?\s*$/m.exec(String(lines(path.join(etcDir, 'os-release')).join('\n')));
    return m ? m[1] : 'unknown';
}
// "v8.3.2-pr-847.1" (the v: a four-part version would read as an IP address to redactLog and health.clean)
function mainappVersion(srcGen) {
    const dir = path.dirname(srcGen);
    const v = (readJson(path.join(dir, 'package.json')) || {}).version || (readJson(path.join(dir, 'manifest.json')) || {}).version;
    return typeof v === 'string' && /^[\w.+-]{1,40}$/.test(v) ? 'v' + v : 'unknown';
}
const hex = (n) => (typeof n === 'number' ? '0x' + n.toString(16).toUpperCase() : '?');
const ver = (v) => (v && v.major !== undefined ? 'v' + v.major + '.' + v.minor : 'v?');
const instText = (m) => (m && typeof m === 'object' ? Object.keys(m).map((k) => k + '=' + m[k]).join(' ') : 'none');
// ytd.js --someip-gen <catalog> <out.json> <oapgen.js> <keys JSON> (root, OAP_APPMGMT: the generator's bundle): what the
// catalog says of the two services (names and ids only) and, for the keys asked, their descriptions -> out.json
function someipGen(catalog, out, oapgen, keys) {
    const r = { info: {}, descs: {} };
    try {
        const db = JSON.parse(fs.readFileSync(catalog, 'utf8'));
        const ifs = db.interfaces || {}, manifest = { proxies: {} };
        r.db = String(db.version);
        IFACES.forEach((i) => {
            const name = Object.keys(ifs).filter((n) => ifs[n] && ifs[n].serviceId === i.serviceId)[0];
            if (!name) return;
            r.info[i.key] = { name: name, serviceId: i.serviceId, version: ifs[name].version, instances: (db.instanceIDs || {})[name] || null };
            if (keys.indexOf(i.key) >= 0) manifest.proxies[name] = i.proxy;
        });
        if (Object.keys(manifest.proxies).length) {
            const gen = require(oapgen).load('IFConfigGenerator').generate(db, manifest);
            IFACES.forEach((i) => { if (r.info[i.key] && manifest.proxies[r.info[i.key].name]) r.descs[i.key] = gen[r.info[i.key].name] || null; });
        }
    } catch (e) { r.error = String(e && e.message || e).slice(0, 200); }
    fs.writeFileSync(out, JSON.stringify(r), { mode: 0o600 });
}

function Audio(opts, handlers) {
    this.opts = opts;
    this.h = handlers; // {time(v), state(v), error(v)}
    this.cc = null;
    this.mp = null;
    this.connId = null;
    this.descP = null;     // the descriptions, found once (descriptions)
    this.from = null;      // {CommandControl, MediaPlayer}: 'MainApp' | 'catalog' | 'built-in'
    this.diag = [];        // what the report says of the services: the lines logged once
    this.unsupported = null; // the line saying this car lacks the services (why), while it does
}
// -> {CommandControl, MediaPlayer}: each from the first source that has it; once a daemon, never rejects
Audio.prototype.descriptions = function () {
    if (!this.descP) this.descP = this.resolve();
    return this.descP;
};
Audio.prototype.resolve = async function () {
    const o = this.opts, out = {}, from = {};
    const missing = IFACES.filter((i) => {
        const d = readJson(path.join(o.srcGen, i.id.replace(/\./g, '_') + '.json'));
        if (!d) return true;
        out[i.key] = d;
        from[i.key] = 'MainApp';
        return false;
    });
    const hasCatalog = fs.existsSync(o.catalog);
    const cat = missing.length && hasCatalog ? await this.fromCatalog(missing.map((i) => i.key)) : null;
    missing.forEach((i) => {
        const d = cat && cat.descs && cat.descs[i.key];
        if (usable(d, i)) { out[i.key] = d; from[i.key] = 'catalog'; } else { out[i.key] = builtin(i.key); from[i.key] = 'built-in'; }
    });
    this.from = from;
    const diag = IFACES.map((i) => 'someip: ' + i.key + ' from ' + from[i.key]);
    diag.push('someip: MainApp ' + mainappVersion(o.srcGen) + ', catalog ' + (!hasCatalog ? 'missing' : !cat ? 'present, not needed'
        : (cat.db ? 'db v' + cat.db : 'not read') + (cat.error ? ', ' + cat.error : '')));
    if (cat && cat.info) {
        IFACES.forEach((i) => {
            const x = cat.info[i.key];
            diag.push('someip: catalog ' + i.key + ' ' + (!x ? 'none with service id ' + hex(i.serviceId) : (x.name === i.id ? '' : 'named ' + x.name + ' ') + hex(x.serviceId) +
                ' ' + ver(x.version) + ' instances ' + instText(x.instances)));
        });
    }
    // what goes to buildProxy, whatever its source (a src-gen file is used unchecked, as before)
    IFACES.forEach((i) => {
        const d = out[i.key] || {}, miss = lacking(d, i);
        diag.push('someip: in use ' + i.key + ' ' + hex(d.serviceId) + ' ' + ver(d.version) + ' ' + i.inst + '=' +
            (d.instances && d.instances[i.inst] !== undefined ? d.instances[i.inst] : 'none') + (miss.length ? ', lacks ' + miss.join(' ') : ''));
    });
    this.diag = diag;
    diag.forEach((l) => o.log(l));
    return out;
};
// the catalog route (child: ytd.js --someip-gen), into the root-only state folder, made again at each start (a firmware
// update changes the catalog) -> its out.json, or {error}
Audio.prototype.fromCatalog = function (keys) {
    const o = this.opts, f = path.join(o.stateDir, 'someip.json');
    return new Promise((resolve) => {
        try {
            if (!fs.existsSync(o.stateDir)) { mkdirp(path.dirname(o.stateDir)); fs.mkdirSync(o.stateDir, 0o700); }
            try { fs.unlinkSync(f); } catch (e) { /* none yet */ }
        } catch (e) { return resolve({ error: 'state dir: ' + e.message }); }
        return cp.execFile(o.someipGenCmd[0], o.someipGenCmd.slice(1).concat([o.catalog, f, o.oapgen, JSON.stringify(keys)]),
            { timeout: 60000, cwd: '/', env: { OAP_APPMGMT: o.appMgmt }, maxBuffer: 64 << 10 }, (e, stdout, stderr) => {
                const r = readJson(f);
                if (r) return resolve(r);
                const last = String(stderr || '').trim().split('\n').pop();
                return resolve({ error: e && e.killed ? 'generator: no answer in 60 s' : 'generator: ' + (last || (e && e.message) || 'no result').slice(0, 200) });
            });
    });
};
// a failed start -> the reason logged: with a built-in description, the car most likely lacks the service
Audio.prototype.why = function (e) {
    const f = this.from || {};
    const guess = IFACES.some((i) => f[i.key] === 'built-in');
    this.unsupported = guess ? 'This car\'s software (' + osVersion(this.opts.etcDir) + ') does not offer the audio connection RideTube uses' : null;
    return this.unsupported ? this.unsupported + ' (' + e.message + ')' : e.message;
};
// "CommandControl from catalog, MediaPlayer from MainApp; MainApp v8.3.2-pr-847.1" (the health check's audio row), '' before
Audio.prototype.sources = function () {
    if (!this.from) return '';
    return IFACES.map((i) => i.key + ' from ' + this.from[i.key]).join(', ') + '; MainApp ' + mainappVersion(this.opts.srcGen);
};
Audio.prototype.init = async function () {
    if (this.cc && this.mp) return;
    const someip = typeof this.opts.someip === 'string' ? require(this.opts.someip) : this.opts.someip;
    const d = await this.descriptions();
    const cc = await someip.buildProxy(d.CommandControl, IFACES[0].inst);
    await cc.init();
    const mp = await someip.buildProxy(d.MediaPlayer, IFACES[1].inst);
    await mp.init();
    const h = this.h;
    const safe = (fn) => (v) => { try { fn(v); } catch (e) { this.opts.log('someip handler: ' + (e && e.stack || e)); } };
    mp.subscribe({ name: 'playerState', onReceive: safe(h.state) });
    mp.subscribe({ name: 'currentItemTime', onReceive: safe(h.time) });
    mp.subscribe({ name: 'playbackErrorEvent', onReceive: safe(h.error) });
    try {
        const r = mp.subscribe({ name: 'currentItemMetadata', onReceive: safe((v) => this.opts.log('player metadata: ' + metadataLine(v))) });
        if (r && typeof r.catch === 'function') r.catch(() => {});
    } catch (e) { /* not in this firmware's MediaPlayer */ }
    this.cc = cc;
    this.mp = mp;
};
Audio.prototype.waitAvailable = async function () {
    const end = Date.now() + this.opts.availWaitMs;
    while (!(await this.cc.isAvailable())) {
        if (Date.now() > end) throw new Error('CommandControl not available');
        await sleep(100);
    }
};
// At start: a connection from our source left by a killed daemon would hold the sink.
Audio.prototype.dropLeftovers = async function () {
    await this.waitAvailable();
    const list = await this.cc.getValue('listOfMainConnections');
    const ours = (Array.isArray(list) ? list : []).filter((c) => c && c.sourceID === SOURCE_ID);
    for (const c of ours) {
        const r = await this.cc.callMethod('disconnect', { mainConnectionID: c.mainConnectionID }, 5000).catch((e) => String(e));
        this.opts.log('leftover connection ' + c.mainConnectionID + (c.connectionState ? ' (' + c.connectionState + ')' : '') + ' disconnect ' + JSON.stringify(r));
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
    const connect = async () => {
        const x = await this.cc.callMethod('connect', { sourceID: SOURCE_ID, sinkID: SINK_ID }, 5000);
        this.opts.log('connect ' + JSON.stringify(x));
        return x;
    };
    let r = await connect();
    if (r && r.amError === 'E_ALREADY_EXISTS') {
        // 7CHD6S: after a pause the car kept our source on a connection of its own, and playFile on it played nothing
        // until the user played again (a fresh connect): so that connection goes and ours is made anew
        await this.dropLeftovers();
        r = await connect();
    }
    if (!r || (r.amError !== 'E_OK' && r.amError !== 'E_ALREADY_EXISTS')) throw new Error('audio connect: ' + (r && r.amError));
    this.connId = r.mainConnectionID;
    if (this.connId === undefined || this.connId === null) this.connId = -1; // id unknown: release sweeps by source
    await this.beforePlayFile();
    const p = await this.mp.callMethod('playFile', { path: file, languageCode: 7695972 }, 5000);
    this.opts.log('playFile ' + JSON.stringify(p));
    if (!p || p.EntError !== 'OK') throw new Error('playFile: ' + (p && p.EntError));
};
// the daemon's hook run just before each playFile (the cluster's list, Daemon.hudList); never fails a play
Audio.prototype.beforePlayFile = function () {
    if (typeof this.preList !== 'function') return Promise.resolve();
    return Promise.resolve().then(() => this.preList()).catch((e) => this.opts.log('before playFile: ' + (e && e.message || e)));
};
// playFile again on the live connection: after a STOP the player needs the file, not PLAY
Audio.prototype.replay = function (file) {
    const p = this.beforePlayFile().then(() => this.mp.callMethod('playFile', { path: file, languageCode: 7695972 }, 5000)).then((r) => {
        this.opts.log('replay ' + JSON.stringify(r));
        if (!r || r.EntError !== 'OK') throw new Error('playFile: ' + (r && r.EntError));
    });
    this.pending = p.catch(() => {}); // release() waits for it, as for play()
    return p;
};
Audio.prototype.button = function (b) {
    if (!this.mp) return Promise.resolve();
    return this.mp.callMethod('sendButtonEvent', { button: b, action: 'PRESS' }, 3000)
        .catch((e) => this.opts.log(b + ' failed: ' + e));
};
// setTime(0) is ignored by the car's player (seen on the car: back to the start, the sound plays on where it was and
// the picture follows it back a second later), so the start is asked as 1 ms
Audio.prototype.seek = function (ms) {
    if (!this.mp) return Promise.resolve();
    return this.mp.callMethod('setTime', { newTimeElapsed: Math.max(1, Math.round(ms)) }, 3000).catch((e) => this.opts.log('setTime failed: ' + e));
};
// Every exit path ends here. Safe to call twice.
Audio.prototype.release = async function () {
    if (this.pending) await this.pending;
    if (this.releasing) await this.releasing;   // one under way (a paused player that plays on): its disconnect first
    if (this.connId === null) return;
    const id = this.connId;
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
        this.opts.log('disconnect failed: ' + e + '; sweeping source ' + SOURCE_ID);
        await this.dropLeftovers().catch((e2) => this.opts.log('sweep failed: ' + e2));
    }
};

module.exports = { Audio: Audio, someipGen: someipGen, SOURCE_ID: SOURCE_ID, SINK_ID: SINK_ID };
