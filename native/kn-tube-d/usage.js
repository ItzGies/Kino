'use strict';
// SPDX-License-Identifier: GPL-3.0-or-later
// usage.js - the data a service pulled over the car's internet connection (the fetcher counts what it downloads and
// says {"ev":"bytes","n"}): this month, the month before, and since the service started (this drive). The same file in
// kn-kino-d and kn-tube-d (CI checks they match); each keeps its own count in state/usage.json, and the app adds
// the two up (Settings card). The month comes from the head unit's clock, which can be off on some cars. Node 8.
const fs = require('fs');

const MAX_N = 1e10;          // one report larger than 10 GB is a bug, not data
const SAVE_MS = 30000;       // written at most this often (flash), and this long after the last count

function monthOf(t) { const d = new Date(t); return d.getUTCFullYear() + '-' + ('0' + (d.getUTCMonth() + 1)).slice(-2); }

class Usage {
    constructor(file, now) {
        this.file = file;
        this.now = now || Date.now;
        this.trip = 0;
        this.timer = null;
        this.savedAt = 0;
        let j = null;
        try { j = JSON.parse(fs.readFileSync(file, 'utf8')); } catch (e) { j = null; }
        this.m = j && typeof j.month === 'string' && j.bytes >= 0 ? { month: j.month, bytes: Number(j.bytes) || 0, last: j.last || null }
            : { month: monthOf(this.now()), bytes: 0, last: null };
    }
    roll() {
        const mo = monthOf(this.now());
        if (mo !== this.m.month) this.m = { month: mo, bytes: 0, last: { month: this.m.month, bytes: this.m.bytes } };
    }
    add(n) {
        n = Number(n);
        if (!(n > 0) || n > MAX_N) return;
        this.roll();
        this.m.bytes += n;
        this.trip += n;
        this.dirty = true;
        if (this.now() - this.savedAt >= SAVE_MS) this.save();
        else if (!this.timer) { this.timer = setTimeout(() => { this.timer = null; this.save(); }, SAVE_MS); if (this.timer.unref) this.timer.unref(); }
    }
    save() {
        if (!this.dirty) return;
        this.dirty = false;
        this.savedAt = this.now();
        try {
            const tmp = this.file + '.tmp';
            fs.writeFileSync(tmp, JSON.stringify(this.m) + '\n', { mode: 0o600 });
            fs.renameSync(tmp, this.file);
        } catch (e) { /* best effort: the count lives on in memory */ }
    }
    // {ev: 'usage', month, bytes (this month), trip (since the service started), last: {month, bytes} | null}
    event() {
        this.roll();
        return { ev: 'usage', month: this.m.month, bytes: this.m.bytes, trip: this.trip, last: this.m.last };
    }
}
const human = (b) => (b >= 1e9 ? (b / 1e9).toFixed(2) + ' GB' : b >= 1e6 ? Math.round(b / 1e6) + ' MB' : Math.round(b / 1e3) + ' kB');

module.exports = { Usage, monthOf, human };
