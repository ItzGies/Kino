'use strict';
// SPDX-License-Identifier: GPL-3.0-or-later
// Kino: the Live sound test (Settings > Diagnostics, iDrive 7 only). Live TV has no end, and BMW's player takes whole
// files; the way tried is one file that says how long it is and is filled while it plays (kinofetch.py, "live sound").
// The first test on the car (0.11.1): it takes one, but reads about 7 MB ahead, and plays silence where nothing was
// filled yet. So this one plays 6 kinds of file with more bytes a second, 12 s each (probes), and measures how far ahead
// of its clock the player reads (its place in the file, /proc/<pid>/fdinfo). Then the AAC and the WAV with the shortest
// read-ahead play 45 s each filled only that far (and MARGIN_MS) ahead, as a live channel would be (finals).
// The lines go to the Diagnostics page (diagLines) and the log. cmd live_test starts it, and again stops it; a play, a
// stop or the YouTube service taking the sound ends it. No picture and no internet. Node 8.
const fs = require('fs');
const path = require('path');
const readline = require('readline');

const ID = 'kinolivetst';       // cache/<id>: shaped as a play's key, so prune() clears what a killed run left
const START_MS = 10000;         // no tick by then: the player did not start the file
const STALL_MS = 3000, DEAD_MS = 10000;
const MARGIN_MS = 4000;         // a final is filled this much further ahead than the player was seen to read
const LEAD_MAX = 40000;         // ... and not played at all when that is more than this: no use for Live TV
const s1 = (ms) => (ms / 1000).toFixed(1) + ' s';

// how far the processes (not ours) that have `file` open are into it: the furthest {pid, name, pos}, or null
function readers(proc, file, skip) {
    let best = null, pids = [];
    try { pids = fs.readdirSync(proc).filter((n) => /^\d+$/.test(n) && skip.indexOf(Number(n)) < 0); } catch (e) { return null; }
    pids.forEach((pid) => {
        let fds;
        try { fds = fs.readdirSync(path.join(proc, pid, 'fd')); } catch (e) { return; }
        fds.forEach((fd) => {
            try {
                if (fs.readlinkSync(path.join(proc, pid, 'fd', fd)) !== file) return;
                const m = /^pos:\s*(\d+)/m.exec(fs.readFileSync(path.join(proc, pid, 'fdinfo', fd), 'utf8'));
                const name = fs.readFileSync(path.join(proc, pid, 'comm'), 'utf8').trim();
                if (m && (!best || Number(m[1]) > best.pos)) best = { pid: Number(pid), name: name, pos: Number(m[1]) };
            } catch (e) { /* gone */ }
        });
    });
    return best;
}

function install(Daemon, h) {
    const P = Daemon.prototype;
    const stop = P.stop, play = P.play, yieldTo = P.yieldTo, onTime = P.onTime, onState = P.onPlayerState, onError = P.onPlaybackError, diagLines = P.diagLines;

    P.liveTestToggle = function () {
        if (h.ID8) return this.emit({ ev: 'error', cmd: 'live_test', msg: 'iDrive 7 only for now' });
        if (this.liveTest) return this.liveTestEnd('stopped by hand');
        return this.liveTestRun();
    };
    P.liveTestRun = async function () {
        const T = this.liveTest = { items: [], cur: null };
        const on = () => this.liveTest === T;
        const dir = path.join(this.opts.cacheDir, ID);
        T.dir = dir;
        this.liveResult = null;
        this.sendDiag();
        try {
            // (as a play's start: what played stops, the YouTube service lets go. The base stop: ours would end the test)
            await Promise.all([stop.call(this, 'idle'), this.stopDownload(), this.handover.yieldPeer()]);
            if (!on()) return undefined;
            this.rmTree(dir);
            h.mkdirp(dir);
            fs.chmodSync(dir, 0o711);
            this.chownFetch(dir);
            await this.liveTestWriter(T);
            await this.ready;
            for (let k = 0; on() && k < T.names.length; k++) await this.liveTestItem(T, 'probe ' + k, T.names[k]);
            const best = (re) => T.items.filter((x) => !x.final && x.why === 'ok' && x.ahead !== undefined && re.test(x.label)).sort((a, b) => a.ahead - b.ahead)[0];
            const finals = [best(/^AAC/), best(/^WAV/)].filter((x) => x && x.ahead + MARGIN_MS <= LEAD_MAX);
            for (let i = 0; on() && i < finals.length; i++) {
                const lead = Math.ceil(finals[i].ahead + MARGIN_MS);
                await this.liveTestItem(T, 'final ' + finals[i].k + ' ' + lead, finals[i].label, lead);
            }
            if (on()) return this.liveTestEnd('ok');
        } catch (e) {
            if (on()) return this.liveTestEnd('failed: ' + (e && e.message || e));
        }
        return undefined;
    };
    // kinofetch.py livetest: makes each file as it is asked and fills it as it is told the player's clock
    P.liveTestWriter = function (T) {
        return new Promise((resolve, reject) => {
            const child = T.child = this.spawnFetchUid(this.opts.fetcher, ['livetest', '--', ID, T.dir], true);
            child.stdin.on('error', () => undefined);
            child.stderr.on('data', (b) => { T.err = (String(T.err || '') + b).slice(-300); });
            child.on('error', (e) => { T.fail = e.message; });
            child.on('close', (code) => {
                const e = new Error('the file\'s writer ended (' + (T.fail || T.err || 'exit ' + code) + ')');
                reject(e);
                if (T.asked) T.asked.reject(e);
                if (T.cur && T.cur.end) T.cur.end(e.message);
            });
            readline.createInterface({ input: child.stdout }).on('line', (l) => {
                let m;
                try { m = JSON.parse(l); } catch (e) { return; }
                if (m.ev === 'live_tests') { T.names = m.names; resolve(); }
                if (m.ev === 'live_file' && T.asked) T.asked.resolve(m);
                if (m.ev === 'live' && T.cur) T.cur.filled = m.ms;
                if (m.ev === 'error') T.fail = m.msg;
            });
        });
    };
    // one file, played to its end (or not): its result goes to T.items
    P.liveTestItem = async function (T, cmd, label, lead) {
        const I = { label: label, final: !!lead, lead: lead, ticks: 0, ms: 0, stalls: 0 };
        const info = await new Promise((resolve, reject) => {
            const timer = setTimeout(() => reject(new Error('the test sound was not made in 60 s')), 60000);
            T.asked = { resolve: (m) => { clearTimeout(timer); resolve(m); }, reject: (e) => { clearTimeout(timer); reject(e); } };
            T.child.stdin.write(cmd + '\n');
        });
        T.asked = null;
        if (this.liveTest !== T) return;
        Object.assign(I, { info: info, k: info.k, filled: info.ms, file: path.join(T.dir, info.name) });
        const over = new Promise((resolve) => { I.end = (why) => { if (!I.why) { I.why = why; resolve(); } }; });
        I.prev = T.cur && T.cur.total;
        I.playAt = I.tickAt = Date.now();
        T.cur = I;
        T.items.push(I);
        const timer = setInterval(() => { try { this.liveTestWatch(T, I); } catch (e) { this.log('live test: ' + e.message); } }, 250);
        try {
            if (T.conn) await this.audio.replay(I.file); else { T.conn = true; await this.audio.play(I.file); }
            // ended while it connected (a play, a stop): that one's release came too early to see this connection
            if (!this.liveTest && !this.cur) await this.audio.release();
        } catch (e) { I.end(String(e && e.message || e)); }
        await over;
        clearInterval(timer);
        if (this.liveTest !== T) return;
        this.log('live test: ' + this.liveTestLine(I));
        if (I.why !== 'ok') {   // a file the player choked on: the next one on a fresh connection
            await this.audio.release().catch((e) => this.log('release: ' + e));
            T.conn = false;
        }
        this.sendDiag();
    };
    P.liveTestWatch = function (T, I) {
        if (I.why) return;
        const now = Date.now(), gap = now - I.tickAt;
        if (!I.ticks) { if (now - I.playAt > START_MS) I.end('the player did not start it'); return; }
        if (gap > DEAD_MS) { I.end('its clock stood still from ' + s1(I.ms)); return; }
        if (gap > STALL_MS && !I.stalled) { I.stalled = true; I.stalls++; }
        const r = readers(this.opts.procDir, I.file, [process.pid, T.child.pid]);
        if (r) {
            const at = Math.max(0, r.pos - I.info.head) / I.info.bps * 1000;   // its place in the file, as time
            I.ahead = Math.max(I.ahead || 0, at - I.ms);
            if (I.final && at > I.filled + 50) I.past = Math.max(I.past || 0, at - I.filled);
        }
        if (now - (T.saidAt || 0) >= 3000) { T.saidAt = now; this.sendDiag(); }
    };
    P.liveTestTick = function (T, v) {
        const I = T.cur;
        if (!I || I.why || !v || !(v.total > 1) || typeof v.elapsed !== 'number') return undefined;
        // (the file before's last times: its own length is another)
        if (!I.ticks && Math.abs(v.total - I.info.total_ms) > 5000 && (v.total === I.prev || v.elapsed > 5000)) return undefined;
        const now = Date.now();
        if (v.elapsed > I.ms || !I.ticks) {
            I.total = v.total;
            I.ticks++;
            I.ms = v.elapsed;
            I.tickAt = now;
            I.stalled = false;
        }
        if (I.final && now - (I.fedAt || 0) >= 200) {
            I.fedAt = now;
            try { T.child.stdin.write('pos ' + Math.max(0, Math.floor(I.ms)) + '\n'); } catch (e) { /* it ended: close says */ }
        }
        if (I.ms >= I.info.test_ms) I.end('ok');
        return undefined;
    };
    P.liveTestLine = function (I) {
        const mb = I.info && I.ahead !== undefined ? (I.ahead * I.info.bps / 1e9).toFixed(1) + ' MB' : '';
        const len = I.total && Math.abs(I.total - I.info.total_ms) > 5000 ? ' | says ' + Math.round(I.total / 60000) + ' min, not ' + Math.round(I.info.total_ms / 60000) : '';
        const read = I.ahead === undefined ? 'reading not seen' : 'reads ' + s1(I.ahead) + ' ahead (' + mb + ')';
        const bad = (I.why && I.why !== 'ok' ? 'NO: ' + I.why + ' | ' : '') + (I.stalls ? 'stalls: ' + I.stalls + ' | ' : '');
        return (I.final ? 'Live, ' + I.label + ', filled ' + s1(I.lead) + ' ahead: ' : (I.k + 1) + '. ' + I.label + ': ') + (I.why ? '' : 'playing ' + s1(I.ms) + ' | ') + bad +
            read + (I.final && I.why ? (I.past ? ' | PAST what was filled, by ' + s1(I.past) : I.why === 'ok' && !I.stalls && I.ahead !== undefined ? ' | GOOD' : '') : '') + len;
    };
    P.liveTestEnd = async function (why) {
        const T = this.liveTest;
        if (!T) return undefined;
        this.liveTest = null;
        const fin = T.items.filter((x) => x.final), good = fin.filter((x) => x.why === 'ok' && !x.stalls && !x.past && x.ahead !== undefined);
        this.liveResult = [why !== 'ok' ? 'Result: NOT FINISHED - ' + why : good.length ? 'Result: OK - ' + good.map((x) => x.label).join(' and ') + ' can be filled while it plays'
            : fin.length ? 'Result: PLAYED WITH PROBLEMS - see below' : 'Result: NO FILE GOOD ENOUGH - the player reads too far ahead of all of them'].concat(T.items.map((x) => this.liveTestLine(x)),
            T.items.length ? ['Please also note what you HEARD: 1 to 6 short tones (that many beeps at the start), then one or two long ones with a beep a second. Which were missing or had gaps?'] : []);
        this.log('live test: ' + this.liveResult[0]);
        if (T.cur) T.cur.end(why);
        try { if (T.child) { T.child.stdin.end(); T.child.kill('SIGKILL'); } } catch (e) { /* gone */ }
        await this.audio.release().catch((e) => this.log('release: ' + e));
        // (a new test meanwhile has its own files in there)
        if (!this.liveTest) { try { this.rmTree(T.dir); } catch (e) { this.log('live test: ' + e.message); } }
        this.sendDiag();
        return undefined;
    };
    // what ends it: a play, a stop, the other service
    P.stop = async function (reason) { if (this.liveTest) await this.liveTestEnd('something else took the sound'); return stop.apply(this, arguments); };
    P.play = async function () { if (this.liveTest) await this.liveTestEnd('a title was played'); return play.apply(this, arguments); };
    P.yieldTo = async function () { if (this.liveTest) await this.liveTestEnd('the YouTube service plays'); return yieldTo.apply(this, arguments); };
    // the player's events are the test's while it runs
    P.onTime = function (v) { return this.liveTest ? this.liveTestTick(this.liveTest, v) : onTime.apply(this, arguments); };
    P.onPlayerState = function (v) {
        const T = this.liveTest, I = T && T.cur;
        if (!T) return onState.apply(this, arguments);
        // (a STOP right after a new file is the one before's)
        if (v === 'PLAYER_STATE_STOP' && I && I.ticks && Date.now() - I.playAt > 2000) I.end('the player stopped at ' + s1(I.ms));
        return undefined;
    };
    P.onPlaybackError = function (v) {
        const T = this.liveTest, I = T && T.cur;
        if (!T) return onError.apply(this, arguments);
        if (I) I.end('the player said ' + JSON.stringify(v).slice(0, 100) + (I.ticks ? ' at ' + s1(I.ms) : ''));
        return undefined;
    };
    // its lines first on the Diagnostics page (after the service's own first line)
    P.diagLines = async function () {
        const out = await diagLines.apply(this, arguments), T = this.liveTest;
        const mine = T ? ['# Live sound test', T.items.length ? 'Running: about 3 minutes in all' : 'Starting...'].concat(T.items.map((x) => this.liveTestLine(x)))
            : this.liveResult ? ['# Live sound test'].concat(this.liveResult) : [];
        out.splice.apply(out, [1, 0].concat(mine));
        return out;
    };
}

module.exports = { install: install, readers: readers, ID: ID };
