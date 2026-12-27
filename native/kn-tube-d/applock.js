'use strict';
// SPDX-License-Identifier: GPL-3.0-or-later
// applock.js - iDrive 8: ctl.sock for the Kino app alone, as on iDrive 7 (the same file in kn-kino-d and kn-tube-d).
// The app is kn_kino8 there; until kn-kino-d 0.1.21 / kn-tube-d 0.1.4 the services did not find it in MainApp's registry
// (or did not look), so the socket stayed open to every app and the phone page refused to start ("the control socket is
// open to every app", seen on a car 27 Dec 2026).
// The registry's app uid has not been seen on an iDrive 8, and a wrong one would lock the app out of its own service, so
// it is tried first: once the app is connected and nothing plays, the socket is locked to that uid and the app's
// connection dropped; the app comes back within a few seconds (it tries every 2 s) and the uid is kept as proven in
// state/app-uid8.json, or it does not come back in TRY_MS and the socket is opened again until the service's next start.
// iDrive 7: nothing here applies. Node 8.
const fs = require('fs');
const os = require('os');
const path = require('path');
const TRY_MS = 20000;

function install(Daemon, isId8) {
    const P = Daemon.prototype, known = P.knownAppUid;
    P.appFile = function () { return isId8(this) ? 'kn_kino8.json' : 'kn_kino.json'; };
    P.knownAppUid = function () {
        if (!isId8(this)) return known.call(this);
        const f = path.join(this.opts.stateDir, 'app-uid8.json');
        if (this.provenUid === undefined) {
            let j = null;
            try { j = JSON.parse(fs.readFileSync(f, 'utf8')); } catch (e) { /* none yet */ }
            this.provenUid = j && this.okAppUid(Number(j.uid)) ? Number(j.uid) : null;
        }
        const u = known.call(this);
        // no entry (0: gone from the registry): root only when a uid was proven here, else as before (shared)
        if (u === null || u === 0) return this.provenUid === null ? null : u;
        if (u === this.provenUid) return u;
        if (u === this.wrongUid) return null;
        const T = this.lockTry;
        if (T && T.uid === u) {
            if (this.client && this.client !== T.old) {   // back through the locked socket: it is the app's uid
                this.lockTry = null;
                this.provenUid = u;
                this.log('ctl.sock: the app came back: uid ' + u + ' is the app\'s');
                try { fs.writeFileSync(f + '.tmp', JSON.stringify({ uid: u }) + '\n', { mode: 0o600 }); fs.renameSync(f + '.tmp', f); } catch (e) { this.log('app uid: ' + e.message); }
                return u;
            }
            if (Date.now() - T.at < (this.opts.lockTryMs || TRY_MS)) return u;
            this.lockTry = null;
            this.wrongUid = u;
            this.log('ctl.sock: the app did not come back under uid ' + u + ': open again (no phone page)');
            return null;
        }
        if (!this.client || this.cur) return null;   // tried only with the app there and nothing playing
        this.log('ctl.sock: trying the registry\'s app uid ' + u);
        this.lockTry = { uid: u, at: Date.now(), old: this.client };
        return u;
    };
    // Diagnostics: what the phone page needs (names only, no addresses)
    P.phoneDiag = function () {
        let nets = {};
        try { nets = (this.opts.interfaces || os.networkInterfaces)(); } catch (e) { /* none */ }
        const names = Object.keys(nets).filter((n) => n !== 'lo' && (nets[n] || []).some((a) => a.family === 'IPv4' || a.family === 4));
        return 'Phone page: ' + (this.sockShared() ? 'cannot start, the control socket is open to every app' + (this.wrongUid ? ' (uid ' + this.wrongUid + ' was not the app\'s)' : '') : 'can start') +
            ' | networks with an address: ' + (names.join(', ') || 'none');
    };
}
module.exports = { install: install };
