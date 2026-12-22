'use strict';
// SPDX-License-Identifier: GPL-3.0-or-later
// kn-kino-d on iDrive 8: BeeMTube2's sound (audio8/audio.js, sound.js, sdkread.js) behind the daemon's interface, the
// one audio7.js has: Audio(opts, {time, state, error}) with init(), dropLeftovers(), why(e), play(file), replay(file),
// button(b), seek(ms), release(), and the members the daemon reads (connId, mp, diag, unsupported, preList, hudMode).
// ytd.js loads this module instead of audio7.js on a head unit with MainApp-21 (/usr/lib/oap-mainapp21).
//
// What differs from iDrive 7, for the daemon:
// - Nothing is asked of the car while the head unit starts: BeeMTube2 0.4.6 found a car's Store apps missing at some
//   starts when its service asked the car's SOME/IP in the same seconds as the app manager and the Store's start step
//   (not proven the cause; it kept away 150 s). Kino keeps away until its app has connected (hello: the app manager
//   has started, registered the apps and launched ours, so that window is over) and the unit has been up appFloorS
//   (30 s), else settleS (150 s) as BeeMTube2. On a G-series iDrive 8 (22 Dec 2026) the app manager started at 12.8 s,
//   the HMI was up at about 16 s and the Store's app drew at about 37 s. init() waits; a play is told how long is left.
// - init() is BeeMTube2's start(), which also drops a connection an earlier run left: dropLeftovers() has nothing to
//   do after it.
// - No head-up display list (mp null): a createPlaylist on the player while it plays stops the sound, and on iDrive 8
//   the playlist is the play itself.
// - Each roll (kino.js: audio.head.m4a rewritten, replayed at the clock) is a new playlist on the dynamic player: the
//   car once answered OK to one and left the list empty, so a replay the player does not take is made again once.
// Node 8: no ?. / ?? / catch without binding.
const fs = require('fs');
const path = require('path');
const inner = require('./audio.js');

const KEYS = ['someip', 'stateDir', 'oapRoot', 'log', 'version', 'availWaitMs'];

function Audio(opts, handlers) {
    // BeeMTube2's defaults, the daemon's own settings over them (only those it shares), then anything given as audio8
    const o = Object.assign({}, inner.DEFAULTS);
    KEYS.forEach((k) => { if (opts[k] !== undefined) o[k] = opts[k]; });
    if (opts.stateDir && !opts.audioConf) o.audioConf = path.join(opts.stateDir, 'audio.json');
    Object.assign(o, opts.audio8 || {});
    if (opts.uptimeFile) o.uptimeFile = opts.uptimeFile;
    if (opts.settleS !== undefined) o.settleS = opts.settleS;
    if (opts.appFloorS !== undefined) o.appFloorS = opts.appFloorS;
    this.opts = o;
    this.appAt = null;          // when the app first connected (appSeen): the start's wait ends at appFloorS then
    const h = handlers || {};
    this.a = new inner.Audio(o, {
        time: (v) => { if (h.time) h.time(v); },
        state: (v) => { if (h.state) h.state(v); },
        error: (v) => { if (h.error) h.error(v); },
        note: (v) => { o.log('sound: ' + (v && v.msg || v)); if (h.note) h.note(v); }
    });
    this.unsupported = null;
    this.preList = null;        // (iDrive 7's head-up list: none here)
    this.hudMode = null;
    this.started = false;
}
Object.defineProperty(Audio.prototype, 'connId', { get: function () { return this.a.connId; } });
Object.defineProperty(Audio.prototype, 'mp', { get: function () { return null; } });
// the daemon's log report: lines (audio7.js keeps a list of the SOME/IP steps)
Object.defineProperty(Audio.prototype, 'diag', {
    get: function () {
        const d = this.a.diag || {}, out = ['iDrive 8 sound: ' + (d.stage || '?') + (d.error ? ' | ' + d.error : '') + ' | tries ' + (d.tries || 0)];
        (d.notes || []).forEach((n) => out.push('note: ' + n));
        if (this.a.sound) {
            try {
                const s = this.a.sound.status();
                out.push('kept: ' + JSON.stringify(s && (s.kept || s.way || s)).slice(0, 400));
            } catch (e) { out.push('kept: ? (' + inner.errText(e) + ')'); }
        }
        return out;
    }
});
/* The app connected (the daemon's hello): the head unit's start is over as far as the app manager goes. */
Audio.prototype.appSeen = function () {
    if (this.appAt) return;
    this.appAt = Date.now();
    const left = this.settleLeft();
    this.opts.log('the app is up: the car\'s audio may be asked for ' + (left > 0 ? 'in ' + Math.ceil(left) + ' s' : 'now'));
};
/* Seconds before the car may be asked: with the app up, until the unit has been up appFloorS; else settleS. 0 once
 * it may. */
Audio.prototype.settleLeft = function () {
    const want = this.opts.settleS || 0;
    if (!want) return 0;
    let up = Infinity;
    try { up = parseFloat(fs.readFileSync(this.opts.uptimeFile, 'utf8')); } catch (e) { /* unknown: no wait */ }
    const floor = this.opts.appFloorS === undefined ? 30 : this.opts.appFloorS;
    return Math.max(0, (this.appAt ? Math.min(want, floor) : want) - up);
};
Audio.prototype.init = async function () {
    if (this.started) return;
    let left = this.settleLeft(), said = false;
    while (left > 0) {
        this.unsupported = 'The car is still starting: the sound can be asked for in ' + Math.ceil(left) + ' s.';
        this.a.diag.stage = 'waiting for the head unit to finish starting (' + Math.ceil(left) + ' s more)';
        if (!said) { said = true; this.opts.log('waiting ' + Math.ceil(left) + ' s before the car\'s audio is asked for: the head unit is starting'); }
        await inner.sleep(Math.min(1000, left * 1000 + 20));
        left = this.settleLeft();
    }
    this.unsupported = null;
    await this.a.start();
    this.started = true;
};
Audio.prototype.dropLeftovers = async function () { return 0; };     // (done by init: BeeMTube2's start)
Audio.prototype.why = function (e) {
    if (this.settleLeft() > 0) return this.unsupported;
    try { return this.a.why(e); } catch (x) { return inner.errText(e || x); }
};
Audio.prototype.play = function (file) { return this.a.play(file); };
// a roll or the head's switch: a new playlist; one the player did not take is made again once (docs/IDRIVE8.md)
Audio.prototype.replay = async function (file, ms) {
    // no live connection (released by a seek or a stop meanwhile): a play of its own, as iDrive 7's playFile on a new
    // connection would be (BeeMTube2's replay goes to iDrive 7's player then)
    if (this.a.connId !== 'snd') return this.a.play(file);
    try {
        return await this.a.replay(file, ms);
    } catch (e) {
        if (!this.a.connId) throw e;   // (released meanwhile: nothing to make again)
        this.opts.log('sound: the next file did not play (' + inner.errText(e) + '): asked once more');
        await inner.sleep(this.opts.replayAgainMs === undefined ? 400 : this.opts.replayAgainMs);
        return this.a.replay(file, ms);
    }
};
Audio.prototype.button = function (b) { return this.a.button(b); };
Audio.prototype.seek = function (ms) { return this.a.seek(ms); };
Audio.prototype.release = function () { return this.a.release(); };
// pause holds the car's player (no new connection at resume): BeeMTube2's daemon asks this
Audio.prototype.holds = function () { return this.a.holds(); };
// "No sound?": the next way to sound; Settings: start the search over
Audio.prototype.noSound = function () { return this.a.snd().nosound(); };
Audio.prototype.resetSound = function () { return this.a.snd().reset(); };
Audio.prototype.status = function () { return this.a.sound ? this.a.sound.status() : null; };

module.exports = { Audio: Audio };
