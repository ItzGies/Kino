'use strict';
// SPDX-License-Identifier: GPL-3.0-or-later
// kn-tube-d: the iDrive 7 sound. This service is ItzGies/iDrive8-RideTube's (jap-ridetube-d 8.1.0); its own sound class
// (ytd.js Audio) is kept whole for iDrive 8, where it plays on the cars tried. On iDrive 7 that class still carries the
// MediaPlayer code of RideTube 0.3.9, while Kino's audio7.js is RideTube 0.5.15's, the one played on the iDrive 7 car
// for months. So on iDrive 7 the daemon gets this: audio7.js (the same file as kn-kino-d's, unchanged) behind the
// interface the daemon calls on its Audio:
//   start() / why() / refresh() / diag {ready, error, stage, tries, binding, cc, mp} / play(file) / replay(file)
//   button(b) / seek(ms) / release() / holds() / connId / playInfo / sound (null) / snd() (iDrive 8 only)
// ytd.js picks it (Sound7) when the head unit is not an iDrive 8 (opts.id8), or MGU_KN_AUDIO=7.
// `node sound7.js --someip-gen ...` is audio7.js's catalog child (it describes a service MainApp's src-gen lacks).
const fs = require('fs');
const path = require('path');
const audio7 = require('./audio7.js');

// what audio7.js reads that the daemon's opts do not have (kn-kino-d's values)
function sound7Opts(opts) {
    const env = process.env;
    return Object.assign({
        catalog: env.MGU_YT_CATALOG || '/etc/oap/someip/someip-interfaces.json',
        appMgmt: '/usr/lib/oap-mainapp/src/AppManagement/AppManagement.js',
        oapgen: path.join(__dirname, 'oapgen.js'),
        someipGenCmd: [process.execPath, __filename, '--someip-gen']
    }, opts, {
        // the daemon's srcGen is null (it searches its srcGens); audio7.js reads MainApp's own
        srcGen: opts.srcGen || env.MGU_YT_SRCGEN || '/usr/lib/oap-mainapp/src-gen'
    });
}

function Sound7(opts, h) {
    this.opts = sound7Opts(opts);
    this.a = new audio7.Audio(this.opts, { time: h.time, state: h.state, error: h.error });
    // the fields the Diagnostics page (diagLines) and the health check read, as the iDrive 8 class keeps them
    this.diag = { ready: false, error: null, stage: 'not started', tries: 0, binding: null, cc: null, mp: null, players: null,
        sources: null, sinks: null, conns: null, listWhy: { listOfMainSources: 'iDrive 7: not asked', listOfMainSinks: 'iDrive 7: not asked' },
        notes: [], play: null, events: {}, dyn: null };
    this.dyn = null;
    this.src = audio7.SOURCE_ID;
    this.sink = audio7.SINK_ID;
    this.srcListed = null;
    this.sinkListed = null;
    this.sound = null;      // (iDrive 8's way found by trying: never here)
    this.playInfo = null;   // (the daemon sets it for iDrive 8's lists: not used by the MediaPlayer)
}
Object.defineProperty(Sound7.prototype, 'connId', { get: function () { return this.a.connId; } });
// audio7.js's two proxies (the health check asks cc; the daemon's tests reach into them) and its verdict on the car
Object.defineProperty(Sound7.prototype, 'cc', { get: function () { return this.a.cc; }, set: function (v) { this.a.cc = v; } });
Object.defineProperty(Sound7.prototype, 'mp', { get: function () { return this.a.mp; } });
Object.defineProperty(Sound7.prototype, 'unsupported', { get: function () { return this.a.unsupported; } });
Sound7.prototype.sources = function () { return this.a.sources(); };
// the route (audio7.js always 1046 -> 1024 on OapGenericMedia); audio.json is shown, not used
Sound7.prototype.conf = function () {
    let c = {};
    try { c = JSON.parse(fs.readFileSync(this.opts.audioConf, 'utf8')) || {}; } catch (e) { /* none */ }
    return { src: audio7.SOURCE_ID, sink: audio7.SINK_ID, inst: 'OapGenericMedia', set: c };
};
// the SOME/IP services up and the leftover connection of our source dropped; rejects with the reason (the daemon retries)
Sound7.prototype.start = async function () {
    const d = this.diag;
    d.tries++;
    try {
        d.stage = 'the SOME/IP binding and the two services';
        await this.a.init();
        d.stage = 'the leftover check';
        await this.a.dropLeftovers();
    } catch (e) {
        d.error = this.a.why(e instanceof Error ? e : new Error(String(e)));
        throw new Error(d.error);
    }
    this.a.unsupported = null;
    d.ready = true;
    d.error = null;
    d.stage = 'ready';
    d.binding = typeof this.opts.someip === 'string' ? this.opts.someip : 'given';
    const from = this.a.from || {};
    d.cc = { file: 'CommandControl from ' + (from.CommandControl || '?'), instance: '1', instances: null, ids: null, available: true };
    d.mp = { file: 'MediaPlayer from ' + (from.MediaPlayer || '?'), instance: 'OapGenericMedia', instances: null, ids: null, available: true };
};
Sound7.prototype.why = function () { return this.diag.error || this.a.unsupported || 'the car\'s audio service is starting'; };
// the connections now (the page's "Connections" line); our source listed if a connection of it is
Sound7.prototype.refresh = async function () {
    const cc = this.a.cc;
    if (!cc) return;
    try {
        const list = await cc.getValue('listOfMainConnections');
        const l = Array.isArray(list) ? list : [];
        this.diag.conns = l.map((c) => c.mainConnectionID + ':' + c.sourceID + '>' + c.sinkID).join(', ');
        if (l.some((c) => c.sourceID === this.src)) this.srcListed = true;
    } catch (e) { this.diag.conns = null; }
};
Sound7.prototype.amPlayerIfaces = function () { return []; };
Sound7.prototype.play = function (file) { return this.a.play(file); };
Sound7.prototype.replay = function (file) { return this.a.replay(file); };   // (iDrive 7: playFile again; no resume in place)
Sound7.prototype.button = function (b) { return this.a.button(b); };
Sound7.prototype.seek = function (ms) { return this.a.seek(ms); };
Sound7.prototype.release = function () { return this.a.release(); };
Sound7.prototype.holds = function () { return false; };
Sound7.prototype.snd = function () { throw new Error('iDrive 8\'s sound search is not used on this car'); };

module.exports = { Sound7: Sound7, sound7Opts: sound7Opts };

if (require.main === module && process.argv[2] === '--someip-gen') {
    audio7.someipGen(process.argv[3], process.argv[4], process.argv[5], JSON.parse(process.argv[6] || '[]'));
}
