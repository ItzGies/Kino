'use strict';
// SPDX-License-Identifier: GPL-3.0-or-later
// Only one of Kino's two services plays (docs/YOUTUBE.md, step 2). kn-kino-d (movies, series) and kn-tube-d
// (YouTube) use the same sound (iDrive 7: source 1046 to sink 1024 on OapGenericMedia; iDrive 8: the dynamic media
// player), the one video layer and the cluster. This file is the same in both services (the prebuilt workflow checks).
//
// Each service listens on a socket of its own for the other, /run/<name>/peer.sock (root only; the control socket
// takes one client, the app, and a new client would drop it):
//   {"cmd":"yield"} -> the service stops what it plays and lets go of the sound, then {"ev":"yielded","was":state|null}
//   {"cmd":"holds"} -> {"ev":"holds","sound":true|false}: whether it has a connection to the car's sound now
// Before a service gives the car a file to play it asks the other to yield (yieldPeer). And no service drops the
// other's connection as a leftover of its own: the start's sweep of source 1046 (and the sweep after a failed
// disconnect) is skipped while the other holds the sound (guardSweep).
// A peer not installed or not running answers nothing at once (no socket): the service goes on as if alone.
const fs = require('fs');
const net = require('net');
const path = require('path');

const NAMES = ['kn-kino-d', 'kn-tube-d'];

// o: { self: 'kn-kino-d'|'kn-tube-d', log, onYield: async () => state played or null, holds: () => bool,
//      mine, theirs (socket paths; tests), yieldMs, holdsMs }
function Handover(o) {
    this.self = o.self;
    this.peer = o.peer || NAMES.filter((n) => n !== o.self)[0];
    this.mine = o.mine || path.join('/run', this.self, 'peer.sock');
    this.theirs = o.theirs || path.join('/run', this.peer, 'peer.sock');
    this.log = o.log || (() => {});
    this.onYield = o.onYield;
    this.holds = o.holds;
    this.yieldMs = o.yieldMs || 8000;   // the other's stop: its STOP and disconnect, a few seconds at worst
    this.holdsMs = o.holdsMs || 1500;
    this.server = null;
}

Handover.prototype.listen = function () {
    try { fs.mkdirSync(path.dirname(this.mine)); } catch (e) { /* there */ }
    try { fs.unlinkSync(this.mine); } catch (e) { /* none */ }
    return new Promise((resolve) => {
        this.server = net.createServer((c) => this.onPeer(c));
        this.server.on('error', (e) => { this.log('hand-over: ' + this.mine + ': ' + e.message); resolve(false); });
        this.server.listen(this.mine, () => {
            try { fs.chmodSync(this.mine, 0o600); } catch (e) { /* tests */ }
            resolve(true);
        });
    });
};

Handover.prototype.close = function () {
    if (this.server) { try { this.server.close(); } catch (e) { /* closed */ } this.server = null; }
    try { fs.unlinkSync(this.mine); } catch (e) { /* gone */ }
};

Handover.prototype.onPeer = function (c) {
    c.setEncoding('utf8');
    let buf = '';
    const reply = (o) => { try { c.write(JSON.stringify(o) + '\n'); } catch (e) { /* gone */ } };
    c.on('error', () => {});
    c.on('data', (d) => {
        buf += d;
        if (buf.length > 4096) { c.destroy(); return; }
        let i;
        while ((i = buf.indexOf('\n')) >= 0) {
            const line = buf.slice(0, i).trim();
            buf = buf.slice(i + 1);
            let m;
            try { m = JSON.parse(line); } catch (e) { continue; }
            if (!m) continue;
            if (m.cmd === 'holds') reply({ ev: 'holds', sound: !!(this.holds && this.holds()) });
            if (m.cmd === 'yield') {
                Promise.resolve().then(() => this.onYield ? this.onYield(m.from || this.peer) : null)
                    .then((was) => reply({ ev: 'yielded', was: was || null }),
                        (e) => { this.log('hand-over: yield: ' + (e && e.message || e)); reply({ ev: 'yielded', was: null, error: String(e && e.message || e) }); });
            }
        }
    });
};

// one question to the other service: its answer (ev `want`), or null (no socket, no answer in ms)
Handover.prototype.ask = function (msg, want, ms) {
    return new Promise((resolve) => {
        let done = false, buf = '';
        const end = (v) => { if (done) return; done = true; clearTimeout(t); try { c.destroy(); } catch (e) { /* */ } resolve(v); };
        const t = setTimeout(() => end(null), ms);
        const c = net.connect(this.theirs);
        c.setEncoding('utf8');
        c.on('error', () => end(null));
        c.on('close', () => end(null));
        c.on('connect', () => c.write(JSON.stringify(msg) + '\n'));
        c.on('data', (d) => {
            buf += d;
            let i;
            while ((i = buf.indexOf('\n')) >= 0) {
                let m = null;
                try { m = JSON.parse(buf.slice(0, i)); } catch (e) { /* */ }
                buf = buf.slice(i + 1);
                if (m && m.ev === want) return end(m);
            }
        });
    });
};

// before this service plays: the other stops and lets go of the sound (or is not there)
Handover.prototype.yieldPeer = async function () {
    if (!fs.existsSync(this.theirs)) return null;
    const t0 = Date.now();
    const r = await this.ask({ cmd: 'yield', from: this.self }, 'yielded', this.yieldMs);
    if (!r) this.log('hand-over: ' + this.peer + ' did not answer in ' + this.yieldMs + ' ms: playing anyway');
    else if (r.was) this.log('hand-over: ' + this.peer + ' was ' + r.was + ': stopped, the sound let go (' + (Date.now() - t0) + ' ms)');
    return r;
};

Handover.prototype.peerHolds = async function () {
    if (!fs.existsSync(this.theirs)) return false;
    const r = await this.ask({ cmd: 'holds' }, 'holds', this.holdsMs);
    return !!(r && r.sound);
};

// the sweeps of source 1046 (audio7.js's dropLeftovers, the iDrive 8 class's) leave the other's connection alone:
// while it holds the sound nothing is dropped (0 dropped). a: the object whose methods call this.dropLeftovers()
Handover.prototype.guardSweep = function (a) {
    if (!a || typeof a.dropLeftovers !== 'function' || a.dropLeftovers.guarded) return;
    const drop = a.dropLeftovers;
    const me = this;
    a.dropLeftovers = async function () {
        if (await me.peerHolds()) {
            me.log('hand-over: ' + me.peer + ' holds the sound: its connection is not a leftover, none dropped');
            return 0;
        }
        return drop.apply(this, arguments);
    };
    a.dropLeftovers.guarded = true;
};

module.exports = { Handover: Handover };
