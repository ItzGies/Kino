'use strict';
// SPDX-License-Identifier: GPL-3.0-or-later
// stremio.js - Kino and a Stremio account (Kino 0.11, kn-kino-d 0.1.18): Continue watching both ways, and the account's
// addons. The same API Stremio's own apps use (stremio-core: https://github.com/Stremio/stremio-core, MIT):
//   sign-in   link.stremio.com/api/v2/create?type=Create -> {code, link, qrcode}; .../read?type=Read&code=X -> {authKey}
//             once approved at link.stremio.com on a phone (Kino never sees a password). getUser -> the email.
//   library   POST api.strem.io/api/datastoreGet {authKey, collection: 'libraryItem', ids: [], all: true} -> items;
//             datastorePut {authKey, collection, changes: [items]}: a newer _mtime wins, as in Stremio.
//   addons    addonCollectionGet {authKey, update: true} -> {addons: [{transportUrl, manifest}]}
// What Kino writes: only the items of what was played here, and only their progress (state.timeOffset, duration,
// lastWatched, video_id, timesWatched, flaggedWatched for a finished movie) with _mtime = when it was watched. The
// watched-episodes field (state.watched, watched.js) is read for the ticks, and gets the episodes finished here added.
//   profiles  (Stremio Supporters) each has its own library and key: getUser's premium_prefs.user_profiles lists them,
//             premiumPrefs/authenticateProfile {authKey: the account's, profileId, pin} -> {authKey, user}
// The key lives in state/stremio.json (root, 0600) and is never logged. Node 8.
const fs = require('fs');
const path = require('path');
const watched = require('./watched.js');

const API = 'https://api.strem.io', LINK = 'https://link.stremio.com';
const SYNC_MS = 10 * 60000, SOON_MS = 15000, POLL_MS = 3000, LINK_MS = 5 * 60000, REQ_MS = 15000;
const FRESH_MS = 60000, RETRY_MS = [15000, 30000, 60000, 120000, 300000];   // a sync this old is made again when the app shows; after a failed one
const PULL_DAYS = 180, PULL_MAX = 150, SLACK_MS = 5000, MIN_MS = 10000;
const METAHUB = (id) => 'https://images.metahub.space/background/medium/' + id + '/img';
const SID_RE = /^[a-z0-9]+[a-z0-9_.:-]*$/i;

function iso(t) { return new Date(t).toISOString(); }
function str(x, n) { return typeof x === 'string' ? x.replace(/[\u0000-\u001f]+/g, ' ').trim().slice(0, n || 200) : ''; }
// "tt123:1:2" -> {s: 1, e: 2}; null for a movie's id
function se(vid) { const m = /:(\d+):(\d+)$/.exec(String(vid || '')); return m ? { s: Number(m[1]), e: Number(m[2]) } : null; }

const refused = (e) => !!(e && e.said && Number(e.code) === 1);

class Stremio {
    constructor(k, key) {
        this.k = k;
        this.d = k.d;
        this.key = key;                    // kino.js's key(): the 11-character key of 'movie:<id>', 'series:<id>', 'ep:<video id>'
        this.api = this.d.opts.stremioApi || API;
        this.linkUrl = this.d.opts.stremioLink || LINK;
        this.file = path.join(k.dir, 'stremio.json');
        const j = k.read(this.file, null) || {};
        this.authKey = typeof j.authKey === 'string' && j.authKey ? j.authKey : null;
        this.email = str(j.email, 120) || null;
        // authKey: the library in use (the account's own, or a profile's); master: the account's when a profile is in use
        this.master = typeof j.master === 'string' && j.master ? j.master : null;
        this.profile = this.master && j.profile && typeof j.profile.id === 'string' ? { id: j.profile.id, name: str(j.profile.name, 40) } : null;
        this.profiles = [];                // [{id: null (the account itself) | id, name, pin}], from getUser
        this.watchedFile = path.join(k.dir, 'stremio-watched.json');
        this.watched = k.read(this.watchedFile, null) || {};   // series id -> its watched field
        this.recent = [];                  // the last sync's newest titles, what became of them (Diagnostics)
        this.useAddons = j.addons !== false;   // the account's addons beside Kino's own (on by default)
        this.syncedFile = path.join(k.dir, 'stremio-synced.json');   // (apart: the key's file is written only when the account changes)
        this.synced = Number((k.read(this.syncedFile, null) || j).synced) || 0;
        this.fails = 0; this.retryT = null; this.again = false;
        this.skew = 0;                     // Stremio's clock minus the car's, ms (its answers' Date): times are compared and sent in Stremio's
        this.code = null; this.codeLink = null; this.linking = null;
        this.error = null;
        this.syncing = null;
        this.timer = setInterval(() => { if (this.authKey) this.sync('every 10 min').catch(() => undefined); }, SYNC_MS);
        if (this.timer.unref) this.timer.unref();
        this.soonT = null;
    }
    save() { this.k.write(this.file, { authKey: this.authKey, email: this.email, addons: this.useAddons, master: this.master, profile: this.profile }, true); }
    status(extra) {
        const st = this.authKey ? 'signed_in' : this.code ? 'code' : 'signed_out';
        return Object.assign({ ev: 'stremio', state: st, email: this.authKey ? this.email : null, code: st === 'code' ? this.code : null,
            link: st === 'code' ? this.codeLink : null, synced: this.synced || null, addons: this.useAddons, syncing: !!this.syncing,
            profiles: this.authKey && this.profiles.length > 1 ? this.profiles.map((x) => ({ id: x.id || '', name: x.name, pin: x.pin })) : [], profile: (this.profile && this.profile.id) || '',
            error: this.error }, extra || {});
    }
    send(extra) { return this.d.emit(this.status(extra)); }
    async http(method, url, body) {
        const r = await this.d.opts.ytRequest(method, url, { Accept: 'application/json' }, body || null, REQ_MS);   // (the helper sends body as JSON)
        if (r.status !== 200) throw new Error('http ' + r.status);
        const t = Date.parse(r.date), off = t - this.now();
        if (isFinite(off)) this.skew = Math.abs(off) > 20000 ? off : 0;
        const j = JSON.parse(r.body);
        if (j && j.error) { const e = new Error(str(j.error.message, 200) || 'refused'); e.code = j.error.code; e.said = true; throw e; }   // (said: by Stremio itself, not a broken connection)
        return j ? j.result : null;
    }
    now() { return (this.d.opts.now || Date.now)(); }
    // the app shows: what was watched on the TV since
    fresh(why) { if (this.authKey && Math.abs(this.now() - this.synced) > FRESH_MS) this.sync(why); }
    call(method, body) { return this.http('POST', this.api + '/api/' + method, Object.assign({ authKey: this.authKey }, body || {})); }

    // ---- sign-in: a code to approve on a phone (link.stremio.com), asked every 3 s for 5 minutes
    async link() {
        if (this.authKey) return this.send();
        this.error = null;
        try {
            const r = await this.http('GET', this.linkUrl + '/api/v2/create?type=Create');
            if (!r || typeof r.code !== 'string' || !/^[A-Za-z0-9]{3,12}$/.test(r.code)) throw new Error('no code');
            this.code = r.code;
            this.codeLink = typeof r.link === 'string' && /^https?:\/\/\S+$/.test(r.link) ? r.link.slice(0, 300) : this.linkUrl + '/?code=' + r.code;
        } catch (e) { this.error = 'Stremio did not answer (' + e.message + ')'; return this.send(); }
        this.d.log('stremio: a sign-in code is shown');
        this.send();
        const code = this.code, until = Date.now() + LINK_MS;
        const run = this.linking = {};
        while (this.linking === run && Date.now() < until) {
            await new Promise((r) => setTimeout(r, POLL_MS));
            if (this.linking !== run) return undefined;
            let r = null;
            try { r = await this.http('GET', this.linkUrl + '/api/v2/read?type=Read&code=' + encodeURIComponent(code)); } catch (e) { continue; }   // (not approved yet: an error)
            if (r && typeof r.authKey === 'string' && r.authKey) {
                this.linking = null; this.code = null; this.codeLink = null;
                this.authKey = r.authKey;
                this.master = null; this.profile = null;
                await this.who();
                this.save();
                this.d.log('stremio: signed in');
                this.send();
                return this.sync('signed in');
            }
        }
        if (this.linking === run) { this.linking = null; this.code = null; this.codeLink = null; this.error = 'The code expired: try again'; this.send(); }
        return undefined;
    }
    // whose key it is: the email, the account's profiles (nothing changes when this cannot be asked)
    async who() {
        let u;
        try { u = await this.http('POST', this.api + '/api/getUser', { authKey: this.master || this.authKey }); } catch (e) { this.d.log('stremio: getUser: ' + e.message); return; }
        if (!u || typeof u !== 'object') return;
        const email = str(u.email, 120) || null, ps = (u.premium_prefs && u.premium_prefs.user_profiles) || {}, own = String(u._id || '');
        if (email !== this.email && !u.parent_id) { this.email = email; this.save(); }
        if (u.parent_id) { this.profiles = []; return; }   // (linked with a profile's own key: that library, no others)
        this.profiles = [{ id: null, name: str(ps[own] && ps[own].name, 40) || (email || '').split('@')[0] || 'Stremio', pin: !!(ps[own] && ps[own].hasPin) }]
            .concat(Object.keys(ps).filter((id) => id !== own && ps[id] && !ps[id].locked).slice(0, 9).map((id, i) => ({ id: id, name: str(ps[id].name, 40) || 'Profile ' + (i + 1), pin: !!ps[id].hasPin })));
    }
    profileKey(id) {
        return this.http('POST', this.api + '/api/premiumPrefs/authenticateProfile', { type: 'AuthenticateProfile', authKey: this.master || this.authKey, profileId: id, pin: '' })
            .then((x) => { if (!x || typeof x.authKey !== 'string' || !x.authKey) throw new Error('no key'); return x.authKey; });
    }
    // another profile's library (id: '' = the account's own)
    async setProfile(id) {
        const x = this.profiles.find((q) => (q.id || '') === String(id || ''));
        if (!this.authKey || !x || (x.id || '') === ((this.profile && this.profile.id) || '')) return this.send();
        if (x.id && x.pin) { this.error = 'That profile has a PIN: Kino cannot open it yet'; return this.send(); }
        if (this.syncing) await this.syncing;
        try {
            const master = this.master || this.authKey, key = x.id ? await this.profileKey(x.id) : master;
            this.authKey = key; this.master = x.id ? master : null; this.profile = x.id ? { id: x.id, name: x.name } : null;
        } catch (e) { this.error = 'Stremio did not open that profile (' + e.message + ')'; return this.send(); }
        this.error = null; this.watched = {}; this.synced = 0;
        this.save();
        // what came from the other library goes; what was watched in the car stays, and is sent to this one
        const p = this.d.positions();
        Object.keys(p).forEach((k) => { if (p[k].from === 'stremio') delete p[k]; });
        this.writePositions(p); this.d.sendPositions();
        this.d.log('stremio: ' + (x.id ? 'a profile' : 'the account itself') + ' in use now');
        return this.sync('profile');
    }
    cancel() { this.linking = null; this.code = null; this.codeLink = null; this.error = null; return this.send(); }
    async unlink() {
        const k = this.authKey, k2 = this.master;
        this.master = null; this.profile = null; this.profiles = []; this.recent = [];
        this.watched = {}; this.k.write(this.watchedFile, {});
        this.authKey = null; this.email = null; this.synced = 0; this.error = null; this.fails = 0;
        if (this.retryT) { clearTimeout(this.retryT); this.retryT = null; }
        this.save();
        this.d.log('stremio: signed out');
        [k, k2].forEach((x) => { if (x) this.http('POST', this.api + '/api/logout', { authKey: x }).catch(() => undefined); });   // (best effort: the key is gone here either way)
        await this.dropAddons();
        return this.send();
    }
    setAddons(on) {
        this.useAddons = on === true;
        this.save();
        this.send();
        if (!this.useAddons) return this.dropAddons();
        return this.authKey ? this.sync('addons on') : undefined;
    }
    // a play ended or stopped: its progress goes up soon (one sync for a few changes)
    soon() {
        if (!this.authKey || this.soonT) return;
        this.soonT = setTimeout(() => { this.soonT = null; this.sync('after a play').catch(() => undefined); }, SOON_MS);
        if (this.soonT.unref) this.soonT.unref();
    }

    // ---- the library: pulled, merged into positions.json, Kino's newer progress pushed
    sync(why) {
        if (!this.authKey) return Promise.resolve(null);
        if (this.syncing) { if (why === 'after a play') this.again = true; return this.syncing; }
        if (this.retryT) { clearTimeout(this.retryT); this.retryT = null; }
        const key = this.authKey;
        this.send({ syncing: true });
        this.syncing = this.syncNow(why).then((n) => {
            this.syncing = null; this.error = null; this.fails = 0; this.synced = this.now();
            this.k.write(this.syncedFile, { synced: this.synced });
            this.send({ changed: n });
            if (this.again) { this.again = false; this.soon(); }
            return n;
        }, async (e) => {
            this.d.log('stremio: sync failed: ' + e.message);
            // only Stremio's own "Session does not exist" (code 1), said twice, unlinks the car. (Until 0.1.27 any error
            // with "auth" or "session" in it did: a certificate "authority" the car could not check, for one)
            let out = false;
            if (refused(e) && this.authKey === key) out = await this.call('getUser').then(() => false, refused);
            // a profile's key that ended: a new one with the account's; that one refused too: signed out
            if (out && this.master && this.profile) {
                out = await this.profileKey(this.profile.id).then((k) => { this.authKey = k; this.save(); return false; }, (x) => (refused(x) ? true : false));
                if (this.authKey !== key) { this.syncing = null; return this.sync('a new key'); }
            }
            this.syncing = null;
            if (this.authKey !== key) return null;   // (unlinked, or linked again, meanwhile)
            if (out) {
                this.d.log('stremio: the account refused the key twice: signed out');
                this.authKey = null; this.email = null; this.master = null; this.profile = null; this.profiles = []; this.save();
                this.error = 'Stremio signed this car out: link it again';
            } else {
                this.error = 'Still linked, but Stremio could not be reached: trying again (' + e.message + ')';
                this.retryT = setTimeout(() => { this.retryT = null; this.sync('again'); }, RETRY_MS[Math.min(this.fails++, RETRY_MS.length - 1)]);
                if (this.retryT.unref) this.retryT.unref();
            }
            this.send();
            return null;
        });
        return this.syncing;
    }
    async syncNow(why) {
        if (!this.profiles.length || why === 'asked' || why === 'app opened') await this.who();
        const items = await this.call('datastoreGet', { collection: 'libraryItem', ids: [], all: true });
        const list = (Array.isArray(items) ? items : []).filter((it) => it && typeof it._id === 'string' && SID_RE.test(it._id) && it.state && (it.type === 'movie' || it.type === 'series'));
        const p = this.d.positions(), byKey = {}, skew = this.skew, from = this.now() + skew - PULL_DAYS * 86400000;
        let pulled = 0;
        const recent = [];
        // the ticks: the series whose watched field changed
        const seen = {};
        list.forEach((it) => { if (it.type === 'series' && typeof it.state.watched === 'string' && it.state.watched.length < 20000 && !(it.removed && !it.temp)) seen[it._id] = it.state.watched; });
        const ticks = Object.keys(seen).filter((x) => seen[x] !== this.watched[x]).concat(Object.keys(this.watched).filter((x) => !(x in seen))).length;
        this.watched = seen;
        if (ticks) this.k.write(this.watchedFile, seen);
        // remote -> here: what Stremio has watched more recently than Kino
        list.filter((it) => (Date.parse(it._mtime) || 0) > from).sort((a, b) => Date.parse(b._mtime) - Date.parse(a._mtime)).slice(0, PULL_MAX).forEach((it) => {
            const k = this.keyOf(it), pct = (ms, of) => (of > 0 ? Math.round(ms * 100 / of) + '%' : ms + ' ms');
            const say = (x) => { if (recent.length < 6) recent.push(((it.state && it.state.video_id) || it._id) + ' ' + pct(Number(it.state.timeOffset) || 0, Number(it.state.duration)) + ', ' + Math.round((this.now() + skew - (Date.parse(it._mtime) || 0)) / 60000) + ' min ago: ' + x); };
            if (!k) return say('not known');
            byKey[k] = it;
            const st = it.state, rt = Date.parse(it._mtime) || 0, l = p[k];
            if (it.removed && !it.temp) return say('taken off the library');   // (taken off the library there)
            const going = Number(st.timeOffset) > 0, done = !going && (Number(st.timesWatched) > 0 || Number(st.flaggedWatched) > 0);
            // the next episode, waiting: Stremio moves there when one is finished (timeOffset 1), often before it knows its
            // length. A stand-in length then; the real one comes with the first play
            const known = Number(st.duration) || (l && l.total) || 0, total = known || 45 * 60000;
            if (!going && !done) return say('not begun');
            // (begun here for a few seconds only, a play that never got going: no reason to keep it over the account's)
            const tiny = l && l.from !== 'stremio' && !l.done && l.ms < MIN_MS;
            if (l && !tiny && rt <= (l.at || 0) + skew + SLACK_MS) return say(l.from === 'stremio' ? 'had it' : 'the car\'s is newer, ' + pct(l.ms, l.total) + (l.done ? ' done' : ''));
            say('taken');
            const e = this.k.keys[k];
            p[k] = { ms: going ? Math.min(Number(st.timeOffset), total) : total, total: total, done: done, at: rt - skew,
                title: (e && (e.label || e.name)) || str(it.name, 120), channel: e && e.t === 'ep' ? str(it.name, 120) : '', duration_s: known ? Math.round(known / 1000) : null, from: 'stremio' };
            pulled++;
        });
        // here -> remote: Kino's progress newer than the account's, for the titles Kino knows
        // (one item per title: of a series' episodes only the one watched last, or an older one could end up in its place)
        const best = {}, ended = {};
        Object.keys(p).forEach((k) => {
            const l = p[k], e = this.k.keys[k];
            if (!l || !e || (e.t !== 'movie' && e.t !== 'ep')) return;
            const it = byKey[k] || list.find((x) => x._id === this.idOf(e));
            const rt = it ? Date.parse(it._mtime) || 0 : 0;
            const at = l.at + skew, id = this.idOf(e);
            if (l.from === 'stremio' || !l.done && l.ms < MIN_MS || !id || !(at > rt + SLACK_MS) || at < from || !(l.total > 0)) return;
            if (l.done && e.t === 'ep') (ended[id] = ended[id] || []).push(e.sid);
            if (!best[id] || at > best[id].l.at) best[id] = { e: e, l: Object.assign({}, l, { at: at }), it: it };
        });
        const changes = [];
        for (const id of Object.keys(best)) {
            const b = best[id], ch = this.change(b.e, b.l, b.it);
            if (!ch) continue;
            if (ended[id]) await this.finished(ch, b, ended[id]);
            changes.push(ch);
        }
        if (changes.length) await this.call('datastorePut', { collection: 'libraryItem', changes: changes });
        changes.forEach((ch) => { if (ch.type === 'series' && ch.state.watched) this.watched[ch._id] = ch.state.watched; });
        this.recent = recent;
        if (pulled) { this.writePositions(p); this.d.sendPositions(); }
        if (this.useAddons) await this.pullAddons().catch((e) => this.d.log('stremio: addons: ' + e.message));
        this.d.log('stremio: sync (' + why + '): ' + list.length + ' in the library, ' + pulled + ' taken, ' + ticks + ' with new ticks, ' + changes.length + ' sent' + (skew ? ', the car\'s clock is ' + Math.round(-skew / 1000) + ' s off' : ''));
        recent.forEach((x) => this.d.log('stremio:   ' + x));
        return pulled + ticks;
    }
    // episodes finished here, on the item to send: ticked, and Stremio at the next one (timeOffset 1, as its own "next")
    async finished(ch, b, sids) {
        let m;
        try { m = await this.k.meta(this.k.keys[b.e.series]); } catch (e) { return; }   // (offline: the progress alone)
        const ids = watched.order(m && m.videos);
        ch.state.watched = watched.add(ch.state.watched, ids, sids);
        if (!b.l.done) return;
        const out = {};
        m.videos.forEach((v) => { if (v && Number(v.season) > 0 && !(Date.parse(v.released) > this.now())) out[v.id] = true; });
        const next = ids[ids.indexOf(b.e.sid) + 1];
        if (ids.indexOf(b.e.sid) >= 0 && next && out[next]) { ch.state.video_id = next; ch.state.timeOffset = 1; }
    }
    // the ids of a series' episodes watched, by the account (null: no such field)
    seenOf(sid, videos) {
        const f = this.authKey && this.watched[sid];
        if (!f) return null;
        const ids = watched.order(videos), s = watched.decode(f, ids), out = {};
        if (!s) return null;
        ids.forEach((id, i) => { if (s[i]) out[id] = true; });
        return out;
    }
    writePositions(p) {
        try {
            const f = path.join(this.d.opts.cacheDir, 'positions.json');
            fs.writeFileSync(f + '.tmp', JSON.stringify(p), { mode: 0o600 });
            fs.renameSync(f + '.tmp', f);
        } catch (e) { this.d.log('stremio: positions: ' + e.message); }
    }
    // a library item's key here (made known to kino.js, so the title shows with its name and picture)
    keyOf(it) {
        const name = str(it.name, 120) || it._id, poster = typeof it.poster === 'string' && /^https:\/\//.test(it.poster) ? it.poster : null;
        if (it.type === 'movie') {
            const k = this.key('movie:' + it._id);
            if (!this.k.keys[k]) this.k.put(k, { t: 'movie', sid: it._id, type: 'movie', name: name, img: METAHUB(it._id), pimg: poster });
            return k;
        }
        const vid = it.state && it.state.video_id;
        const x = se(vid);
        if (typeof vid !== 'string' || !x || vid.indexOf(it._id + ':') !== 0) return null;
        const sk = this.key('series:' + it._id), k = this.key('ep:' + vid);
        if (!this.k.keys[sk]) this.k.put(sk, { t: 'series', sid: it._id, type: 'series', name: name, img: METAHUB(it._id), pimg: poster });
        if (!this.k.keys[k]) this.k.put(k, { t: 'ep', sid: vid, type: 'series', series: sk, name: name, label: name + ' S' + x.s + ' E' + x.e, img: METAHUB(it._id), pimg: poster });
        return k;
    }
    idOf(e) { return e.t === 'ep' ? (this.k.keys[e.series] || {}).sid : e.sid; }
    // the item to send: the account's own (its watched field, library flags, other fields kept), Kino's progress on it
    change(e, l, it) {
        const s = e.t === 'ep' ? this.k.keys[e.series] : e;
        if (!s || typeof s.sid !== 'string') return null;
        const base = it ? JSON.parse(JSON.stringify(it)) : {
            _id: s.sid, name: s.name || s.sid, type: e.t === 'ep' ? 'series' : 'movie', poster: s.pimg || null, posterShape: 'poster',
            removed: true, temp: true, _ctime: iso(l.at), behaviorHints: { defaultVideoId: null, featuredVideoId: null, hasScheduledVideos: false },
            state: { lastWatched: null, timeWatched: 0, timeOffset: 0, overallTimeWatched: 0, timesWatched: 0, flaggedWatched: 0, duration: 0, video_id: null, watched: null, noNotif: false } };
        const st = base.state = base.state || {};
        const sameVideo = e.t !== 'ep' || st.video_id === e.sid, wasDone = sameVideo && !(Number(st.timeOffset) > 0) && Number(st.timesWatched) > 0;
        st.lastWatched = iso(l.at);
        st.duration = Math.round(l.total);
        st.timeOffset = l.done ? 0 : Math.round(l.ms);
        if (e.t === 'ep') st.video_id = e.sid;
        if (l.done && !wasDone) st.timesWatched = (Number(st.timesWatched) || 0) + 1;
        if (l.done && e.t === 'movie') st.flaggedWatched = 1;
        if (base.removed) base.temp = true;   // (as Stremio does when a title off the library is played: Continue watching shows it)
        base._mtime = iso(l.at);
        return base;
    }
    // the account's addons, after Kino's own (until 0.1.20 they replaced them: a stream addon added in the car was gone).
    // acct: from the account only; those go when the account drops them, is unlinked or its addons are turned off
    async pullAddons() {
        const r = await this.call('addonCollectionGet', { update: true });
        const urls = (r && Array.isArray(r.addons) ? r.addons : []).map((a) => a && a.transportUrl).filter((u) => typeof u === 'string' && this.k.okAddonUrl(u));
        if (!urls.length || !this.authKey || !this.useAddons) return;
        const have = this.k.addons;
        const list = have.filter((a) => !a.acct || urls.indexOf(a.url) >= 0);   // (their order, the user's, stays)
        urls.forEach((u) => { if (!list.some((a) => a.url === u) && list.length < 24) list.push({ url: u, acct: true }); });
        this.d.log('stremio: ' + urls.length + ' addons in the account, ' + list.filter((a) => a.acct).length + ' of them beside Kino\'s own');
        await this.setList(list);
    }
    async dropAddons() { return this.setList(this.k.addons.filter((a) => !a.acct)); }
    async setList(list) {
        const now = this.k.addons;
        if (!list.length || list.map((a) => a.url).join('|') === now.map((a) => a.url).join('|')) return;
        this.k.addons = list;
        this.k.write(this.k.addonsFile, list, true);
        this.k.cache = {};
        this.k.feedDisk = {};
        await this.k.sendAddons();
    }
    diag() {
        return 'Stremio: ' + (this.authKey ? 'linked' + (this.email ? ' (' + this.email.replace(/^(.).*?@/, '$1***@') + ')' : '') + ', last sync ' +
            (this.synced ? Math.round((Date.now() - this.synced) / 60000) + ' min ago' : 'never') + (this.useAddons ? ', addons from the account' : '') + (this.profiles.length > 1 ? ', ' + this.profiles.length + ' profiles, ' + (this.profile ? 'one of them' : 'the account\'s own') + ' in use' : '') : this.code ? 'showing a sign-in code' : 'not linked') +
            (this.error ? ' | ' + this.error : '') + (this.recent.length ? ' | newest: ' + this.recent.slice(0, 4).join('; ') : '');
    }
}
module.exports = { Stremio, se };
