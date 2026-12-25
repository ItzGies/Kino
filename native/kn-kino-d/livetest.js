'use strict';
// SPDX-License-Identifier: GPL-3.0-or-later
// Kino: the Live sound test (Settings > Diagnostics, iDrive 7 only). Live TV has no end, and BMW's player takes whole
// files; kinofetch.py's LiveSound is one file that says it is hours long and is filled while it plays. This plays such a
// file for 160 s, filled 30, 20, 12 and then 6 s ahead, and writes down what the player does with it:
//   - does it take the file, does its clock run, does it stall, stop or say an error;
//   - how far ahead of its clock it reads (its place in the file, /proc/<pid>/fdinfo): past what is filled it would
//     read zeros. That number says how far behind the broadcast Live TV has to play.
// The lines go to the Diagnostics page (diagLines) and the log. cmd live_test starts it, and again stops it; a play, a
// stop or the YouTube service taking the sound ends it. No picture and no internet. Node 8.
const fs = require('fs');
const path = require('path');
const readline = require('readline');

const ID = 'kinolivetst';       // cache/<id>: shaped as a play's key, so prune() clears what a killed run left
const START_MS = 20000;         // no tick by then: the player did not start the file
const STALL_MS = 3000, DEAD_MS = 15000;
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
        const T = this.liveTest = { at: Date.now(), lines: [], parts: [], stalls: 0, longest: 0, ms: 0, ticks: 0 };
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
            await this.liveTestFile(T);
            if (!on()) return undefined;
            await this.ready;
            if (!on()) return undefined;
            T.playAt = T.tickAt = Date.now();
            T.timer = setInterval(() => { try { this.liveTestWatch(T); } catch (e) { this.log('live test: ' + e.message); } }, 500);
            await this.audio.play(T.file);
            // ended while it connected (a play, a stop): that one's release came too early to see this connection
            if (!on() && !this.liveTest && !this.cur) await this.audio.release();
        } catch (e) {
            if (on()) return this.liveTestEnd('failed: ' + (e && e.message || e));
        }
        return undefined;
    };
    // kinofetch.py livetest: makes the file, then fills it as it is told the player's clock. Resolves once it is there
    P.liveTestFile = function (T) {
        return new Promise((resolve, reject) => {
            const timer = setTimeout(() => reject(new Error('the test sound was not made in 60 s')), 60000);
            const child = T.child = this.spawnFetchUid(this.opts.fetcher, ['livetest', '--', ID, T.dir], true);
            child.stdin.on('error', () => undefined);
            child.stderr.on('data', (b) => { T.err = (String(T.err || '') + b).slice(-300); });
            child.on('error', (e) => { clearTimeout(timer); reject(e); });
            child.on('close', (code) => {
                clearTimeout(timer);
                const why = 'the file\'s writer ended (' + (T.fail || T.err || 'exit ' + code) + ')';
                if (!T.info) reject(new Error(why)); else if (this.liveTest === T) this.liveTestEnd('failed: ' + why);
            });
            readline.createInterface({ input: child.stdout }).on('line', (l) => {
                let m;
                try { m = JSON.parse(l); } catch (e) { return; }
                if (m.ev === 'live_file') { clearTimeout(timer); T.info = m; T.filled = m.ms; T.file = path.join(T.dir, m.name); resolve(); }
                if (m.ev === 'live') T.filled = m.ms;
                if (m.ev === 'error') T.fail = m.msg;
            });
        });
    };
    P.liveTestWatch = function (T) {
        if (this.liveTest !== T) return undefined;
        const now = Date.now(), gap = now - T.tickAt;
        if (!T.ticks && now - T.playAt > START_MS) return this.liveTestEnd('the player did not start the file');
        if (T.ticks && gap > DEAD_MS) return this.liveTestEnd('the player\'s clock stood still from ' + s1(T.ms));
        if (T.ticks && gap > STALL_MS && !T.stalled) { T.stalled = true; T.stalls++; T.stallAt = T.stallAt || T.ms; }
        const r = T.ticks ? readers(this.opts.procDir, T.file, [process.pid, T.child.pid]) : null;
        if (r) {
            const i = T.info;
            // (its place in the file as time; the kernel may hold more than it was given, never less)
            const at = Math.max(0, r.pos - i.head) / i.slot * i.spf * 1000 / i.rate, p = this.liveTestPart(T);
            T.reader = r.name;
            T.ahead = Math.max(T.ahead || 0, at - T.ms);
            p.ahead = Math.max(p.ahead || 0, at - T.ms);
            if (at > T.filled + 50) { p.past = true; T.past = Math.max(T.past || 0, at - T.filled); }
        }
        if (now - (T.saidAt || 0) >= 3000) { T.saidAt = now; this.sendDiag(); }
        return undefined;
    };
    P.liveTestPart = function (T) {
        const k = Math.min(T.info.leads.length - 1, Math.floor(T.ms / T.info.part_ms));
        return T.parts[k] || (T.parts[k] = { lead: T.info.leads[k] });
    };
    P.liveTestTick = function (T, v) {
        if (!T.info || !v || !(v.total > 1) || typeof v.elapsed !== 'number') return undefined;
        const now = Date.now();
        if (v.elapsed > T.ms || !T.ticks) {
            if (T.ticks) T.longest = Math.max(T.longest, now - T.tickAt);
            else { T.startMs = now - T.playAt; T.total = v.total; }
            T.ticks++;
            T.ms = v.elapsed;
            T.tickAt = now;
            T.stalled = false;
        }
        this.liveTestPart(T).seen = true;
        if (now - (T.fedAt || 0) >= 200) {
            T.fedAt = now;
            try { T.child.stdin.write('pos ' + Math.max(0, Math.floor(T.ms)) + '\n'); } catch (e) { /* it ended: close says */ }
        }
        return T.ms >= T.info.test_ms ? this.liveTestEnd('ok') : undefined;
    };
    P.liveTestLines = function (T) {
        const out = [];
        if (T.info && T.ticks) {
            out.push('The player started after ' + s1(T.startMs) + ' and says the file is ' + Math.round(T.total / 60000) + ' min long (' + Math.round(T.info.total_ms / 60000) + ' expected)');
            out.push('Its clock reached ' + s1(T.ms) + ' of ' + s1(T.info.test_ms) + ' | stalls: ' + T.stalls + (T.stallAt ? ' (the first at ' + s1(T.stallAt) + ')' : '') + ' | longest gap between ticks: ' + s1(T.longest));
            out.push(T.reader ? 'It reads up to ' + s1(T.ahead) + ' ahead (' + T.reader + ')' + (T.past ? ' | PAST what was filled, by ' + s1(T.past) : ' | never past what was filled')
                : 'How far ahead it reads: not seen (no process has the file open)');
            T.parts.forEach((p, k) => { if (p) out.push('Part ' + (k + 1) + ', filled ' + s1(p.lead) + ' ahead: ' + (p.ahead === undefined ? 'reading not seen' : 'read ' + s1(p.ahead) + ' ahead' + (p.past ? ', PAST the filled part' : ''))); });
        }
        return out;
    };
    P.liveTestEnd = async function (why) {
        const T = this.liveTest;
        if (!T) return undefined;
        this.liveTest = null;
        clearInterval(T.timer);
        const good = why === 'ok' && !T.stalls && !T.past;
        this.liveResult = [why !== 'ok' ? 'Result: NOT FINISHED - ' + why : good ? 'Result: OK - the player played the whole test' : 'Result: PLAYED WITH PROBLEMS - see below'].concat(this.liveTestLines(T),
            T.ticks ? ['Please also note what you HEARD: 4 parts of 40 s, the tone steps up, 1 to 4 beeps a second. Any gap, and in which part?'] : []);
        this.liveResult.forEach((l) => this.log('live test: ' + l));
        try { if (T.child) { T.child.stdin.end(); T.child.kill('SIGKILL'); } } catch (e) { /* gone */ }
        await this.audio.release().catch((e) => this.log('release: ' + e));
        // (a new test meanwhile has its own file in there)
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
        const T = this.liveTest;
        if (!T) return onState.apply(this, arguments);
        if (v === 'PLAYER_STATE_STOP' && T.ticks) return this.liveTestEnd('the player stopped at ' + s1(T.ms));
        return undefined;
    };
    P.onPlaybackError = function (v) {
        if (this.liveTest && !this.liveTest.playAt) return undefined;   // (the one before's)
        return this.liveTest ? this.liveTestEnd('the player said ' + JSON.stringify(v).slice(0, 120) + (this.liveTest.ticks ? ' at ' + s1(this.liveTest.ms) : ' before it played')) : onError.apply(this, arguments);
    };
    // its lines first on the Diagnostics page (after the service's own first line)
    P.diagLines = async function () {
        const out = await diagLines.apply(this, arguments), T = this.liveTest;
        const mine = T ? ['# Live sound test', T.ticks ? 'Running: ' + s1(T.ms) + ' of ' + s1(T.info.test_ms) : 'Starting...'].concat(this.liveTestLines(T).slice(1))
            : this.liveResult ? ['# Live sound test'].concat(this.liveResult) : [];
        out.splice.apply(out, [1, 0].concat(mine));
        return out;
    };
}

module.exports = { install: install, readers: readers, ID: ID };
