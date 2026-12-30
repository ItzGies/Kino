'use strict';
// SPDX-License-Identifier: GPL-3.0-or-later
// Kino: the Stremio side of kn-kino-d. Installed onto ytd.js's Daemon (the playback engine RideTube built: BMW
// MediaPlayer audio, ytdec video, the window in RAM) by install(). It answers the app's browse commands from Stremio
// addons, in the shapes RideTube's app already draws:
//   feed home   movie catalogs as shelves         feed subs   series catalogs as shelves
//   feed wl     Library: what was played here     playlists   the series played here; playlist <id>: its episodes
//   search q    every addon catalog that searches related <id>: the episodes after this one (Up next)
//   thumb <id>  the item's 16:9 picture (background, episode still, or the poster on a dark band)
// Every movie, series and episode gets an 11-character key (ids stay YouTube-shaped, so the app, the cache folders and
// positions.json need no change); state/kino-keys.json maps the key to the Stremio id.
// play <key>: the stream addons are asked, the http(s) streams ranked for the car (H.264 up to the quality's height;
// HEVC, 4K, HDR, 10-bit and remuxes left out), and kinofetch.py gets the best one on its stdin (never on disk or in a
// log: debrid links carry tokens). A file the car cannot decode ("unsupported:") moves on to the next stream.
// Node 8: no ?. / ?? / catch without binding / object spread.
const fs = require('fs');
const path = require('path');
const cp = require('child_process');
const crypto = require('crypto');
const { Stremio } = require('./stremio.js');
const intro = require('./intro.js');   // Kino 0.11: Skip intro, learned from the series' earlier episodes   // Kino 0.11: a Stremio account's Continue watching and addons

const CINEMETA = 'https://v3-cinemeta.strem.io/manifest.json';
const OPENSUBS = 'https://opensubtitles-v3.strem.io/manifest.json';
const DEFAULT_ADDONS = [CINEMETA, OPENSUBS];
const ADDONS_MAX = 24, KEYS_MAX = 5000, SHELVES = 8, SHELF_ITEMS = 20, RESULTS_MAX = 60, CANDS = 8;
const MANIFEST_MS = 86400000, STREAMS_MS = 600000, META_MS = 3600000, CATALOG_MS = 900000;
const REQ_MS = 12000;
const KEY_RE = /^[A-Za-z0-9_-]{11}$/;
// what the car cannot decode or should not fetch on a phone's data (the title, name and filename are looked at)
const BAD_RE = /\b(hevc|[xh]\.?265|av1|vp9|10.?bit|hi10p?|hdr(?:10)?\+?|dolby.?vision|dovi|dv|2160p|4k|uhd|remux|3d|h?sbs|iso)\b/i;
const LANG3 = { en: 'eng', fr: 'fre', nl: 'dut', de: 'ger', es: 'spa', it: 'ita', pt: 'por', ru: 'rus', zh: 'chi', ko: 'kor',
    pl: 'pol', ro: 'rum', sv: 'swe', da: 'dan', fi: 'fin', nb: 'nor', cs: 'cze', hu: 'hun', tr: 'tur', el: 'gre', ar: 'ara',
    he: 'heb', ja: 'jpn', uk: 'ukr', bg: 'bul', hr: 'hrv', sk: 'slo', sl: 'slv', th: 'tha', vi: 'vie', id: 'ind' };
const KINO_CAPS = ['related', 'remote', 'proxy', 'loop', 'subs', 'subs_toggle', 'kino', 'sound_level', 'trailer', 'fresh', 'usage', 'stremio', 'intro'];   // sound_level: Steady volume, Dialogue boost (0.1.16); trailer, fresh (New episodes), usage (the data meter): 0.1.17
const FRESH_SERIES = 8;   // New episodes: this many of the series played most recently are looked at
const YT_RE = /^[A-Za-z0-9_-]{11}$/;

function key(s) {
    return crypto.createHash('sha1').update(String(s)).digest('base64').replace(/\+/g, '-').replace(/\//g, '_').slice(0, 11);
}
function baseOf(u) { return String(u).replace(/\/manifest\.json(\?.*)?$/, ''); }
function okUrl(u) { return typeof u === 'string' && /^https:\/\/[^\s/]+\/\S*manifest\.json(\?\S*)?$/.test(u) && u.length < 2048; }
function str(x, n) { return typeof x === 'string' ? x.replace(/[\u0000-\u001f]+/g, ' ').trim().slice(0, n || 200) : ''; }
function runtimeS(r) {
    const m = /(\d+)\s*h(?:ours?)?\s*(\d+)?|(\d+)\s*m/i.exec(String(r || ''));
    if (!m) return null;
    return m[3] ? Number(m[3]) * 60 : Number(m[1]) * 3600 + (Number(m[2]) || 0) * 60;
}
// a resource the manifest offers for this type and id
function offers(m, name, type, id) {
    if (!m || !Array.isArray(m.resources)) return false;
    for (const r of m.resources) {
        const rn = typeof r === 'string' ? r : r && r.name;
        if (rn !== name) continue;
        const types = (r && Array.isArray(r.types)) ? r.types : m.types;
        const pfx = (r && Array.isArray(r.idPrefixes)) ? r.idPrefixes : m.idPrefixes;
        if (Array.isArray(types) && types.indexOf(type) < 0) continue;
        if (id && Array.isArray(pfx) && pfx.length && !pfx.some((p) => String(id).indexOf(p) === 0)) continue;
        return true;
    }
    return false;
}
function img(meta) {
    if (meta.background && /^https:\/\//.test(meta.background)) return meta.background;
    if (/^tt\d+$/.test(meta.id)) return 'https://images.metahub.space/background/medium/' + meta.id + '/img';
    return /^https:\/\//.test(meta.poster || '') ? meta.poster : null;
}
// a title's poster (2:3): the addon's, else Stremio's image service for an IMDb id
function posterOf(meta) {
    if (/^https:\/\//.test(meta.poster || '')) return meta.poster;
    return /^tt\d+$/.test(meta.id) ? 'https://images.metahub.space/poster/medium/' + meta.id + '/img' : null;
}
// the sound languages a stream's label names (639-1 codes; 'multi' for several): flags, names, release tags
const FLAG = { GB: 'en', US: 'en', AU: 'en', FR: 'fr', DE: 'de', AT: 'de', NL: 'nl', ES: 'es', MX: 'es', IT: 'it', PT: 'pt', BR: 'pt',
    PL: 'pl', RU: 'ru', UA: 'uk', JP: 'ja', KR: 'ko', CN: 'zh', TW: 'zh', TR: 'tr', SE: 'sv', DK: 'da', NO: 'no', FI: 'fi',
    CZ: 'cs', HU: 'hu', GR: 'el', IL: 'he', SA: 'ar', IN: 'hi', RO: 'ro', BG: 'bg', HR: 'hr', RS: 'sr', TH: 'th', VN: 'vi' };
const LANG_WORDS = [
    ['en', /\b(english|eng)\b/i], ['fr', /\b(french|fran[cç]ais|truefrench|vff|vfq|vf2?)\b/i], ['de', /\b(german|deutsch)\b/i],
    ['nl', /\b(dutch|nederlands|vlaams|flemish)\b/i], ['es', /\b(spanish|espa[nñ]ol|castellano|latino)\b/i], ['it', /\b(italian|italiano)\b/i],
    ['pt', /\b(portuguese|portugu[eê]s|dublado)\b/i], ['pl', /\b(polish|polski|lektor)\b/i], ['ru', /\b(russian|rus)\b/i],
    ['ja', /\b(japanese|jpn)\b/i], ['ko', /\b(korean|kor)\b/i], ['hi', /\b(hindi)\b/i], ['tr', /\b(turkish|t[uü]rk[cç]e)\b/i],
    ['multi', /\b(multi|dual[ .-]?audio)\b/i],
];
const LANG_TAGS = { ENG: 'en', FRE: 'fr', FR: 'fr', GER: 'de', DE: 'de', NL: 'nl', ITA: 'it', SPA: 'es', ESP: 'es', PL: 'pl', RUS: 'ru', JPN: 'ja', KOR: 'ko', HIN: 'hi', TUR: 'tr' };
function langsOf(text) {
    const out = [], add = (l) => { if (l && out.indexOf(l) < 0) out.push(l); };
    const t = String(text || '');
    const re = /([\u{1F1E6}-\u{1F1FF}])([\u{1F1E6}-\u{1F1FF}])/gu;   // a flag: two regional indicator letters
    let m;
    while ((m = re.exec(t))) add(FLAG[String.fromCharCode(m[1].codePointAt(0) - 0x1F1E6 + 65, m[2].codePointAt(0) - 0x1F1E6 + 65)]);
    LANG_WORDS.forEach(([l, r]) => { if (r.test(t)) add(l); });
    (t.match(/\b[A-Z]{2,3}\b/g) || []).forEach((w) => add(LANG_TAGS[w]));   // (upper case only: "IT", "DE" as words are not tags)
    return out;
}
// how a stream's languages suit the sound asked for: orig (the film's own) or a 639-1 code
function langScore(langs, pref) {
    const named = langs.filter((l) => l !== 'multi');
    if (!pref || pref === 'orig') return langs.indexOf('multi') >= 0 ? 5 : named.length && named.indexOf('en') < 0 ? -15 : 0;
    if (named.indexOf(pref) >= 0) return 45;
    if (langs.indexOf('multi') >= 0) return 15;
    return named.length ? -45 : 0;
}
// a stream's height from its label (0: not said)
function resOf(text) { const r = /\b(2160|1440|1080|720|576|480|360)p\b/i.exec(text || ''); return r ? Number(r[1]) : 0; }
// SRT or WebVTT -> [[start_ms, end_ms, text]]
function parseSubs(t) {
    const out = [], re = /(\d{1,2}):(\d\d):(\d\d)[,.](\d{3})\s*-->\s*(\d{1,2}):(\d\d):(\d\d)[,.](\d{3})[^\n]*\n([\s\S]*?)(?:\r?\n\r?\n|$)/g;
    const ms = (h, m, s, f) => ((Number(h) * 60 + Number(m)) * 60 + Number(s)) * 1000 + Number(f);
    let m;
    t = String(t).replace(/\r/g, '');
    while ((m = re.exec(t)) && out.length < 5000) {
        const text = m[9].replace(/<[^>]+>/g, '').replace(/\{\\[^}]*\}/g, '').trim();
        if (text) out.push([ms(m[1], m[2], m[3], m[4]), ms(m[5], m[6], m[7], m[8]), text.slice(0, 300)]);
    }
    return out;
}
// how well a stream suits the car; null: not at all
function score(s, height, order, pref) {
    if (!s || typeof s.url !== 'string' || !/^https?:\/\//.test(s.url)) return null;   // torrents (infoHash), YouTube, external
    const bh = s.behaviorHints || {};
    const text = [s.name, s.title, s.description, bh.filename].filter((x) => typeof x === 'string').join(' ');
    if (BAD_RE.test(text)) return null;
    const r = /\b(2160|1440|1080|720|576|480|360)p\b/i.exec(text), res = r ? Number(r[1]) : 0;
    let sc = 0;
    if (res) sc += res <= height ? 100 - (height - res) / 20 : 40 - (res - height) / 20;   // the quality's height, or just under it
    else sc += 50;
    if (/\b(x\.?264|h\.?264|avc)\b/i.test(text)) sc += 15;
    if (/\b(web-?dl|webrip|bluray|brrip)\b/i.test(text)) sc += 5;
    if (/\b(cam|ts|telesync|hdcam|screener)\b/i.test(text)) sc -= 60;
    const gb = Number(bh.videoSize) > 0 ? Number(bh.videoSize) / 1e9 : (function () {
        const m = /([\d.]+)\s*(GB|MB)\b/i.exec(text);
        return m ? Number(m[1]) / (/mb/i.test(m[2]) ? 1000 : 1) : 0;
    })();
    if (gb > 6) sc -= (gb - 6) * 6;                 // a smaller file at the same height: less data, less flash
    sc += langScore(langsOf(text), pref);
    return sc - order * 2;                          // the addons' order (the user's) breaks ties
}

const QSTEPS = [1080, 720, 480, 360];

function Kino(d) {
    this.d = d;
    this.log = d.log;
    this.dir = d.opts.stateDir;
    this.addonsFile = path.join(this.dir, 'kino-addons.json');
    this.keysFile = path.join(this.dir, 'kino-keys.json');
    this.addons = this.read(this.addonsFile, null);
    if (!Array.isArray(this.addons)) this.addons = DEFAULT_ADDONS.map((u) => ({ url: u }));
    this.keys = this.read(this.keysFile, {});
    if (!this.keys || typeof this.keys !== 'object') this.keys = {};
    this.cache = {};      // url -> {t, j}
    this.inflight = {};   // url -> the promise of a fetch under way (two asks at once: one request)
    this.feedsFile = path.join(this.dir, 'kino-feeds.json');
    this.feedDisk = this.read(this.feedsFile, {});   // which -> {t, items, shelves, addons}: Movies and Series as last seen
    if (!this.feedDisk || typeof this.feedDisk !== 'object') this.feedDisk = {};
    this.episodes = {};   // series key -> [episode keys], in order (Up next)
    this.saveTimer = null;
    this.stremio = new Stremio(this, key);   // (does nothing until an account is linked)
}
// an addon's address: https ending in manifest.json (tests: a local http one with opts.addonHttpOk)
Kino.prototype.okAddonUrl = function (u) { return okUrl(u) || (!!this.d.opts.addonHttpOk && /^http:\/\/127\.0\.0\.1:\d+\/\S*manifest\.json$/.test(u)); };
Kino.prototype.read = function (f, dflt) {
    try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch (e) { return dflt; }
};
// sure: on the disk before it takes the old one's place. The car's power goes without a word, and a file renamed but not
// yet written is empty at the next start (the linked account gone, 29 Dec 2026)
Kino.prototype.write = function (f, v, sure) {
    try {
        const fd = fs.openSync(f + '.tmp', 'w', 0o600);
        try { fs.writeFileSync(fd, JSON.stringify(v)); if (sure) fs.fsyncSync(fd); } finally { fs.closeSync(fd); }
        fs.renameSync(f + '.tmp', f);
    } catch (e) { this.log('kino: ' + path.basename(f) + ': ' + e.message); }
};
Kino.prototype.saveKeys = function () {
    if (this.saveTimer) return;
    this.saveTimer = setTimeout(() => {
        this.saveTimer = null;
        const ks = Object.keys(this.keys);
        if (ks.length > KEYS_MAX) ks.sort((a, b) => (this.keys[a].at || 0) - (this.keys[b].at || 0)).slice(0, ks.length - KEYS_MAX).forEach((k) => { delete this.keys[k]; });
        this.write(this.keysFile, this.keys);
    }, 2000);
    if (this.saveTimer.unref) this.saveTimer.unref();
};
Kino.prototype.put = function (k, v) {
    const old = this.keys[k] || {};
    this.keys[k] = Object.assign(old, v, { at: Date.now() });
    this.saveKeys();
    return k;
};
// GET url as JSON (the fetch uid's helper: the uplink's DNS, the Store's proxy), kept keepMs
// https redirects are followed (3 at most): Cinemeta's catalogs answer 302 to cinemeta-catalogs.strem.io
Kino.prototype.get = function (url, keepMs) {
    const c = this.cache[url];
    if (keepMs && c && Date.now() - c.t < keepMs) return Promise.resolve(c.j);
    if (this.inflight[url]) return this.inflight[url];
    const p = this.fetchJson(url, keepMs);
    this.inflight[url] = p;
    const done = () => { if (this.inflight[url] === p) delete this.inflight[url]; };
    p.then(done, done);
    return p;
};
Kino.prototype.fetchJson = async function (url, keepMs) {
    let r, at = url;
    for (let hop = 0; ; hop++) {
        r = await this.d.opts.ytRequest('GET', at, { Accept: 'application/json' }, null, REQ_MS);
        if (!(r.status >= 301 && r.status <= 308 && r.status !== 304) || hop >= 3) break;
        const next = r.location ? require('url').resolve(at, r.location) : '';
        if (!/^https:\/\//.test(next) && !/^http:\/\/(127\.0\.0\.1|localhost)[:/]/.test(next)) throw new Error('redirect to ' + (next ? 'a non-https address' : 'nowhere'));
        at = next;
    }
    if (r.status !== 200) throw new Error('http ' + r.status);
    const j = JSON.parse(r.body);
    if (keepMs) {
        this.cache[url] = { t: Date.now(), j: j };
        const us = Object.keys(this.cache);
        if (us.length > 300) us.slice(0, 100).forEach((u) => { delete this.cache[u]; });
    }
    return j;
};
// the manifests, fetched when missing or a day old (a failure keeps the old one)
Kino.prototype.manifests = async function () {
    let changed = false;
    await Promise.all(this.addons.map(async (a) => {
        if (a.manifest && Date.now() - (a.t || 0) < MANIFEST_MS) return;
        try {
            const m = await this.get(a.url, 0);
            if (!m || typeof m.id !== 'string') throw new Error('not a manifest');
            a.manifest = m;
            a.t = Date.now();
            changed = true;
        } catch (e) { this.log('kino: addon ' + (a.manifest ? a.manifest.id : 'manifest') + ': ' + e.message); }
    }));
    if (changed) this.write(this.addonsFile, this.addons);
    return this.addons.filter((a) => a.manifest);
};
Kino.prototype.item = function (meta, type) {
    if (!meta || typeof meta.id !== 'string' || !meta.id) return null;
    const series = type === 'series';
    const k = this.put(key(type + ':' + meta.id), { t: series ? 'series' : 'movie', sid: meta.id, type: type, name: str(meta.name, 120) || meta.id, img: img(meta), pimg: posterOf(meta) });
    const year = str(meta.releaseInfo, 20), genres = Array.isArray(meta.genres) ? meta.genres.filter((g) => typeof g === 'string').slice(0, 2).join(', ') : '';
    const it = { id: k, title: str(meta.name, 120) || meta.id, channel: [year, genres].filter(Boolean).join(' · '), duration_s: runtimeS(meta.runtime),
        meta: [meta.imdbRating ? '\u2605 ' + str(String(meta.imdbRating), 5) : '', series ? 'Series' : ''].filter(Boolean) };
    if (series) it.pl = true;
    if (this.keys[k].pimg) it.poster = true;   // the app draws it as a poster (thumb kind poster)
    return it;
};
Kino.prototype.catalog = async function (a, c, extra) {
    const u = baseOf(a.url) + '/catalog/' + encodeURIComponent(c.type) + '/' + encodeURIComponent(c.id) + (extra ? '/' + extra : '') + '.json';
    const j = await this.get(u, extra && /^search=/.test(extra) ? 120000 : CATALOG_MS);
    return (Array.isArray(j && j.metas) ? j.metas : []).map((m) => this.item(m, c.type)).filter(Boolean);
};
// feed home (movies) / subs (series): the catalogs needing no extra, as shelves
Kino.prototype.shelves = async function (type) {
    const as = await this.manifests(), jobs = [];
    as.forEach((a) => (Array.isArray(a.manifest.catalogs) ? a.manifest.catalogs : []).forEach((c) => {
        if (!c || c.type !== type || jobs.length >= SHELVES) return;
        if ((Array.isArray(c.extra) ? c.extra : []).some((x) => x && x.isRequired)) return;
        if (Array.isArray(c.extraRequired) && c.extraRequired.length) return;
        const name = str(c.name, 40) || c.id, own = a.url === CINEMETA;
        jobs.push({ a: a, c: c, title: own ? name + (type === 'series' ? ' series' : ' movies') : name + ' \u00b7 ' + str(a.manifest.name, 30) });
    }));
    const got = await Promise.all(jobs.map((j) => this.catalog(j.a, j.c).then((items) => ({ title: j.title, items: items.slice(0, SHELF_ITEMS) }),
        (e) => { this.log('kino: catalog ' + j.c.type + '/' + j.c.id + ': ' + e.message); return null; })));
    const shelves = got.filter((s) => s && s.items.length);
    if (!shelves.length && jobs.length) throw new Error('feed offline');
    return shelves;
};
Kino.prototype.library = function (all) {
    const p = this.d.positions(), ids = Object.keys(p).sort((a, b) => p[b].at - p[a].at);
    // (in progress: one episode per series, the one watched last, as Continue watching on the first page and Stremio)
    const seen = {}, last = (id) => { const s = this.keys[id].t === 'ep' && this.keys[id].series; if (!s) return true; if (seen[s]) return false; seen[s] = true; return true; };
    return ids.filter((id) => this.keys[id] && (all || last(id) && !p[id].done)).map((id) => {
        const e = this.keys[id], r = p[id];
        return { id: id, title: e.label || e.name, channel: e.series && this.keys[e.series] ? this.keys[e.series].name : (e.year || ''), duration_s: r.duration_s || null, meta: [], poster: !!e.pimg };
    });
};
// Movies / Series: the shelves last seen go out at once (from disk, so also right after a restart); when they are older
// than CATALOG_MS the addons are asked again and the fresh ones follow. A failed refresh keeps what was shown.
const addonsSig = (k) => k.addons.map((a) => a.url).join('|');
Kino.prototype.feedShelves = async function (which) {
    const old = this.feedDisk[which], sig = addonsSig(this);
    const usable = old && old.addons === sig && Array.isArray(old.shelves) && old.shelves.length;
    const fresh = usable && Date.now() - old.t < CATALOG_MS;
    if (usable) this.d.emit({ ev: 'feed', which: which, items: old.items, shelves: old.shelves, partial: !fresh });
    if (fresh) return undefined;
    let shelves;
    try { shelves = await this.shelves(which === 'home' ? 'movie' : 'series'); } catch (e) {
        if (!usable) throw e;
        this.log('kino: feed ' + which + ': ' + e.message + ' (the last one stays)');
        return this.d.emit({ ev: 'feed', which: which, items: old.items, shelves: old.shelves });
    }
    const items = [].concat.apply([], shelves.map((s) => s.items)).slice(0, 100);
    this.feedDisk[which] = { t: Date.now(), items: items, shelves: shelves, addons: sig };
    this.write(this.feedsFile, this.feedDisk);
    this.d.emit({ ev: 'feed', which: which, items: items, shelves: shelves });
    this.warmPosters(shelves);
    return undefined;
};
// the first posters of the first shelves fetched ahead (one at a time, behind what the screen asks): they show at once
Kino.prototype.warmPosters = function (shelves) {
    const ids = [];
    shelves.slice(0, 3).forEach((sh) => sh.items.slice(0, 8).forEach((it) => { if (it.poster && ids.indexOf(it.id) < 0) ids.push(it.id); }));
    if (this.warming) return;
    this.warming = true;
    const next = () => {
        // (a film playing: the warm-up waits - pictures are decoded in JavaScript, and ytdec needs the processor)
        if (this.d.filmPlaying && this.d.filmPlaying()) { const tm = setTimeout(next, 5000); if (tm.unref) tm.unref(); return; }
        const id = ids.shift();
        if (!id) { this.warming = false; return; }
        this.d.posterData(id).then(next, next);
    };
    next();
};
Kino.prototype.feed = async function (which) {
    try {
        if (which === 'home' || which === 'subs') return this.feedShelves(which);
        if (which === 'wl' || which === 'hist') return this.d.emit({ ev: 'feed', which: which, items: this.library(which === 'hist'), shelves: [] });
        return this.d.emit({ ev: 'feed', which: which, error: 'unknown feed' });
    } catch (e) {
        this.log('kino: feed ' + which + ': ' + e.message);
        return this.d.emit({ ev: 'feed', which: which, error: 'feed offline' });
    }
};
Kino.prototype.search = async function (q) {
    q = typeof q === 'string' ? q.trim().slice(0, 100) : '';
    if (!q) return this.d.emit({ ev: 'error', msg: 'empty search' });
    const as = await this.manifests(), jobs = [];
    as.forEach((a) => (Array.isArray(a.manifest.catalogs) ? a.manifest.catalogs : []).forEach((c) => {
        const ex = Array.isArray(c && c.extra) ? c.extra : [];
        const can = ex.some((x) => x && x.name === 'search') || (Array.isArray(c && c.extraSupported) && c.extraSupported.indexOf('search') >= 0);
        if (can && (c.type === 'movie' || c.type === 'series') && jobs.length < 10) jobs.push({ a: a, c: c });
    }));
    const lists = await Promise.all(jobs.map((j) => this.catalog(j.a, j.c, 'search=' + encodeURIComponent(q)).catch((e) => { this.log('kino: search ' + j.c.id + ': ' + e.message); return null; })));
    if (jobs.length && lists.every((l) => l === null)) return this.d.emit({ ev: 'error', msg: 'search offline' });
    const out = [], seen = {};
    for (let i = 0; out.length < RESULTS_MAX; i++) {   // interleaved: the best of each list first
        let any = false;
        lists.forEach((l) => { if (l && l[i]) { any = true; if (!seen[l[i].id]) { seen[l[i].id] = 1; out.push(l[i]); } } });
        if (!any) break;
    }
    return this.d.emit({ ev: 'results', q: q, items: out.slice(0, RESULTS_MAX) });
};
Kino.prototype.meta = async function (e) {
    const as = await this.manifests();
    for (const a of as) {
        if (!offers(a.manifest, 'meta', e.type, e.sid)) continue;
        try {
            const j = await this.get(baseOf(a.url) + '/meta/' + encodeURIComponent(e.type) + '/' + encodeURIComponent(e.sid) + '.json', META_MS);
            if (j && j.meta) return j.meta;
        } catch (x) { this.log('kino: meta: ' + x.message); }
    }
    throw new Error('feed offline');
};
// a series' episodes, in order (specials last), each with its key
Kino.prototype.episodeItems = async function (sk) {
    const s = this.keys[sk];
    const m = await this.meta(s);
    const vids = (Array.isArray(m.videos) ? m.videos : []).filter((v) => v && typeof v.id === 'string');
    const sn = (v) => (Number(v.season) > 0 ? Number(v.season) : 1e6);
    vids.sort((x, y) => sn(x) - sn(y) || (Number(x.episode) || 0) - (Number(y.episode) || 0));
    const now = Date.now();
    const seen = this.stremio.seenOf(s.sid, m.videos) || {};
    const items = vids.filter((v) => !v.released || Date.parse(v.released) <= now + 86400000).map((v) => {
        const se = Number(v.season) > 0 ? 'S' + v.season + ' E' + v.episode : 'Special ' + (v.episode || '');
        const name = str(v.name || v.title, 100);
        const k = this.put(key('ep:' + v.id), { t: 'ep', sid: v.id, type: 'series', series: sk, name: s.name, label: s.name + ' ' + se,
            img: /^https:\/\//.test(v.thumbnail || '') ? v.thumbnail : s.img, pimg: s.pimg || null });
        return { id: k, title: se + (name ? ' \u00b7 ' + name : ''), channel: s.name, duration_s: runtimeS(v.runtime) || runtimeS(m.runtime),   // (the series' runtime when the episode has none: "22 min")
            meta: v.released ? [String(v.released).slice(0, 10)] : [], seen: seen[v.id] === true ? true : undefined };   // (seen: ticked in the Stremio account)
    });
    this.episodes[sk] = items.map((i) => i.id);
    return items;
};
// a title's trailer on YouTube (Kino 0.10: the Trailer button, played by kn-tube-d): Cinemeta's trailerStreams or
// trailers; an episode asks for its series'. {ev: trailer, id, yt: an 11-character video id | null}
Kino.prototype.trailer = async function (id) {
    const e = this.keys[id], base = e && (e.t === 'ep' ? this.keys[e.series] : e);
    if (!base || (base.t !== 'movie' && base.t !== 'series')) return this.d.emit({ ev: 'trailer', id: String(id), yt: null });
    try {
        const m = await this.meta(base);
        const ts = (Array.isArray(m.trailerStreams) ? m.trailerStreams : []).map((x) => x && x.ytId);
        const tr = (Array.isArray(m.trailers) ? m.trailers : []).filter((x) => x && (!x.type || x.type === 'Trailer')).map((x) => x.source);
        return this.d.emit({ ev: 'trailer', id: id, yt: ts.concat(tr).find((x) => typeof x === 'string' && YT_RE.test(x)) || null });
    } catch (x) { return this.d.emit({ ev: 'trailer', id: id, yt: null, error: 'feed offline' }); }
};
// New episodes (Kino 0.10): a series you had caught up on that has had an episode since. Of the series played most
// recently: the last episode played here was finished, and the one after it came out after the day it was watched
// (not one that was already out when you stopped). Newest first: {ev: fresh, items: [episode items], next: [the next
// episode of each of those series, out already, in the order played: "I have 20 minutes"]}
Kino.prototype.fresh = async function () {
    const p = this.d.positions(), last = {}, order = [];
    Object.keys(p).sort((a, b) => (p[b].at || 0) - (p[a].at || 0)).forEach((id) => {
        const e = this.keys[id];
        if (!e || e.t !== 'ep' || !this.keys[e.series] || last[e.series]) return;
        last[e.series] = id;
        order.push(e.series);
    });
    const out = [], next = [], now = Date.now();
    for (const sk of order.slice(0, FRESH_SERIES)) {
        const r = p[last[sk]];
        if (!r || !r.done) continue;
        let eps;
        try { eps = await this.episodeItems(sk); } catch (x) { continue; }
        const i = eps.findIndex((x) => x.id === last[sk]), nx = i >= 0 ? eps[i + 1] : null;
        if (!nx || p[nx.id]) continue;
        const rel = Date.parse((nx.meta && nx.meta[0]) || ''), day = Date.parse(new Date(r.at || 0).toISOString().slice(0, 10));
        if (rel > now) continue;
        next.push(nx);
        if (rel > day) out.push({ it: nx, rel: rel });
    }
    out.sort((a, b) => b.rel - a.rel);
    return this.d.emit({ ev: 'fresh', items: out.map((x) => x.it), next: next });
};
Kino.prototype.playlists = function () {
    const p = this.d.positions(), seen = {}, out = [];
    Object.keys(p).sort((a, b) => p[b].at - p[a].at).forEach((id) => {
        const e = this.keys[id], sk = e && e.series;
        if (!sk || seen[sk] || !this.keys[sk]) return;
        seen[sk] = 1;
        out.push({ id: sk, title: this.keys[sk].name, count: null, meta: ['Last: ' + (e.label || '').replace(this.keys[sk].name + ' ', '')], thumb: sk, poster: !!this.keys[sk].pimg });
    });
    return this.d.emit({ ev: 'playlists', items: out });
};
Kino.prototype.playlist = async function (id) {
    const s = this.keys[id];
    if (!s || s.t !== 'series') return this.d.emit({ ev: 'playlist', id: String(id), error: 'bad playlist' });
    try {
        const items = await this.episodeItems(id);
        return this.d.emit({ ev: 'playlist', id: id, title: s.name, items: items });
    } catch (e) {
        this.log('kino: episodes: ' + e.message);
        return this.d.emit({ ev: 'playlist', id: id, error: 'feed offline' });
    }
};
Kino.prototype.related = async function (id) {
    const e = this.keys[id];
    if (!e || e.t !== 'ep') return this.d.emit({ ev: 'related', id: String(id), items: [] });
    try {
        const eps = await this.episodeItems(e.series), i = eps.findIndex((x) => x.id === id);
        return this.d.emit({ ev: 'related', id: id, items: i >= 0 ? eps.slice(i + 1, i + 11) : [] });
    } catch (x) { return this.d.emit({ ev: 'related', id: id, error: 'related offline' }); }
};
// the http(s) streams for a movie or an episode, best first: [{url, headers, label}]. Every stream addon is asked at
// once; once one has answered with something playable, the slower ones get STREAMS_GRACE_MS more, not the whole
// REQ_MS (a slow addon no longer holds every play). Their answers are kept STREAMS_MS (a quality change, a replay).
const STREAMS_GRACE_MS = 1500;
Kino.prototype.streams = async function (e, height, pref) {
    const as = await this.manifests(), all = [], t0 = Date.now();
    // why there is none, for the player's message: addons asked, not answering, their streams, the torrents among them
    const why = { asked: 0, failed: 0, found: 0, torrents: 0, msg: '' };
    let early = null;
    const grace = new Promise((r) => { early = r; });
    const asked = Promise.all(as.map(async (a, order) => {
        if (!offers(a.manifest, 'stream', e.type, e.sid)) return;
        why.asked++;
        const u = baseOf(a.url) + '/stream/' + encodeURIComponent(e.type) + '/' + encodeURIComponent(e.sid) + '.json';
        try {
            const j = await this.get(u, STREAMS_MS), ss = Array.isArray(j && j.streams) ? j.streams : [];
            let ok = 0;
            ss.forEach((s, i) => {
                const sc = score(s, height || 720, order * 50 + i, pref);
                why.found++;
                if (s && s.infoHash && !s.url) why.torrents++;
                if (sc === null) return;
                ok++;
                const px = s.behaviorHints && s.behaviorHints.proxyHeaders && s.behaviorHints.proxyHeaders.request;
                const bh = s.behaviorHints || {};
                all.push({ sc: sc, url: s.url, headers: px && typeof px === 'object' ? px : {}, label: str((s.name || '') + ' ' + (s.title || s.description || ''), 120), addon: str(a.manifest.name, 40),
                    res: resOf([s.name, s.title, s.description, bh.filename].filter((x) => typeof x === 'string').join(' ')),
                    langs: langsOf([s.name, s.title, s.description, bh.filename].filter((x) => typeof x === 'string').join(' ')) });
            });
            if (!ok) {
                delete this.cache[u];   // (nothing to play: asked again the next time, not kept 10 minutes)
                this.log('kino: ' + str(a.manifest.name, 40) + ': ' + ss.length + ' streams, none for the car');
            }
            if (all.length) setTimeout(early, STREAMS_GRACE_MS);
        } catch (x) { why.failed++; why.msg = x.message; this.log('kino: streams from ' + str(a.manifest.name, 40) + ': ' + x.message); }
    }));
    await Promise.race([asked, grace]);
    const got = all.slice().sort((x, y) => y.sc - x.sc);
    this.log('kino: streams in ' + (Date.now() - t0) + ' ms');
    const out = got.slice(0, CANDS);
    out.why = why;
    // the heights the streams offer (576p counts as 480p: the setting's steps), for the player's quality list
    out.avail = QSTEPS.filter((q) => all.some((c) => (c.res === 576 ? 480 : c.res) === q)).map(String);
    // the languages their labels name, most streams first
    const n = {};
    all.forEach((c) => c.langs.forEach((l) => { if (l !== 'multi') n[l] = (n[l] || 0) + 1; }));
    out.langs = Object.keys(n).sort((a, b) => n[b] - n[a]);
    return out;
};
// what the player says when a title has no stream (why: streams()'s); the app translates these (main.js errorText)
function noStreamMsg(w) {
    if (!w || !w.asked) return 'No stream addon for this title: add one on the Addons page, with the link on your phone';
    if (w.failed === w.asked) return /ENOTFOUND|EAI_AGAIN|ENETUNREACH|EHOSTUNREACH/.test(w.msg) ? 'No internet yet: try again in a moment' : 'The stream addons did not answer (' + w.msg + ')';
    if (!w.found) return 'The stream addons have nothing for this title';
    if (w.torrents === w.found) return w.found + ' streams found, but only torrents: the car needs direct links';
    return w.found + ' streams found, none the car can play: it needs direct links, H.264 up to 1080p';
}
// Up next: the next episode's streams asked while this one plays (kept STREAMS_MS), so it starts without that wait
Kino.prototype.prefetchNext = function (id, height) {
    const e = this.keys[id], list = e && e.t === 'ep' ? this.episodes[e.series] : null;
    const i = list ? list.indexOf(id) : -1, next = i >= 0 ? this.keys[list[i + 1]] : null;
    if (next) this.streams(next, height, this.d.kinoAudio).catch(() => undefined);
};
Kino.prototype.subtitles = async function (e, hl) {
    const as = await this.manifests(), want = [LANG3[hl] || hl, hl];
    for (const a of as) {
        if (!offers(a.manifest, 'subtitles', e.type, e.sid)) continue;
        try {
            const j = await this.get(baseOf(a.url) + '/subtitles/' + encodeURIComponent(e.type) + '/' + encodeURIComponent(e.sid) + '.json', STREAMS_MS);
            const subs = (Array.isArray(j && j.subtitles) ? j.subtitles : []).filter((s) => s && /^https:\/\//.test(s.url) && want.indexOf(String(s.lang)) >= 0);
            for (const s of subs.slice(0, 3)) {
                const r = await this.d.opts.ytRequest('GET', s.url, null, null, REQ_MS);
                const cues = r.status === 200 ? parseSubs(r.body) : [];
                if (cues.length > 10) return { lang: hl, cues: cues };
            }
        } catch (x) { this.log('kino: subtitles: ' + x.message); }
    }
    return null;
};
// the addon list: {ev:'addons', items:[{url, name, id, types, resources}]}; add/remove keep at least one catalog addon
Kino.prototype.sendAddons = async function () {
    await this.manifests();
    return this.d.emit({ ev: 'addons', stremio: !!(this.stremio && this.stremio.authKey && this.stremio.useAddons), items: this.addons.map((a) => ({ url: a.url.replace(/\/[^/]{20,}\/manifest\.json/, '/\u2026/manifest.json'),
        acct: !!a.acct, name: a.manifest ? str(a.manifest.name, 60) : '?', id: a.manifest ? str(a.manifest.id, 80) : '', ok: !!a.manifest,
        resources: a.manifest && Array.isArray(a.manifest.resources) ? a.manifest.resources.map((r) => (typeof r === 'string' ? r : r && r.name)).filter(Boolean) : [] })) });
};
Kino.prototype.addAddon = async function (u) {
    u = String(u || '').trim().replace(/^stremio:\/\//, 'https://');
    const no = (msg) => { this.d.emit({ ev: 'error', cmd: 'addon_add', msg: msg }); return { error: msg }; };
    if (!okUrl(u)) return no('An addon is an https address ending in manifest.json');
    const there = this.addons.filter((a) => a.url === u)[0];
    if (there) { if (there.acct) { delete there.acct; this.write(this.addonsFile, this.addons); } await this.sendAddons(); return { ok: true }; }
    if (this.addons.length >= ADDONS_MAX) return no('Too many addons: remove one first');
    try {
        const m = await this.get(u, 0);
        if (!m || typeof m.id !== 'string' || !Array.isArray(m.resources)) throw new Error('not a Stremio addon manifest');
        this.addons.push({ url: u, manifest: m, t: Date.now() });
        this.write(this.addonsFile, this.addons);
        this.log('kino: addon added: ' + str(m.name, 60));
    } catch (e) { return no('The addon did not answer (' + e.message + ')'); }
    await this.sendAddons();
    return { ok: true };
};
Kino.prototype.removeAddon = function (i) {
    i = Number(i);
    if (!(i >= 0 && i < this.addons.length) || this.addons.length <= 1) return this.d.emit({ ev: 'error', cmd: 'addon_remove', msg: 'cannot remove' });
    this.addons.splice(i, 1);
    this.write(this.addonsFile, this.addons);
    this.cache = {};
    this.feedDisk = {};
    return this.sendAddons();
};
Kino.prototype.moveAddon = function (i, by) {
    i = Number(i);
    const j = i + (by < 0 ? -1 : 1);
    if (!(i >= 0 && i < this.addons.length && j >= 0 && j < this.addons.length)) return this.sendAddons();
    const t = this.addons[i];
    this.addons[i] = this.addons[j];
    this.addons[j] = t;
    this.write(this.addonsFile, this.addons);
    return this.sendAddons();
};

// Diagnostics: the addons by name, and which of them give streams (no links: they can hold a login)
Kino.prototype.diag = function () {
    return 'Addons: ' + this.addons.map((a) => (a.manifest ? str(a.manifest.name, 40) + (offers(a.manifest, 'stream', 'movie', 'tt1') || offers(a.manifest, 'stream', 'series', 'tt1') ? ' (streams)' : '') : 'one that did not answer yet') +
        (a.acct ? ' [Stremio]' : '')).join(', ');
};

// ---- the Daemon's side
function install(Daemon, Account, h) {
    const P = Daemon.prototype;
    P.kinoInit = function () {
        if (this.kino) return this.kino;
        this.opts.spare = false;          // no yt-dlp to keep warm
        this.kino = new Kino(this);
        return this.kino;
    };
    // the YouTube account: Kino has none. Signed in for the app's pages; the feeds come from the addons
    Account.prototype.status = function () { return { ev: 'auth', state: 'signed_in' }; };
    Account.prototype.load = function () { return null; };
    Account.prototype.token = function () { return Promise.reject(Object.assign(new Error('no account'), { signedOut: true })); };
    Account.prototype.start = function () { return this.emit(this.status()); };
    Account.prototype.signOut = function () { return this.emit(this.status()); };
    Account.prototype.resumeAt = function () { return Promise.resolve(0); };
    // no YouTube history, SponsorBlock, yt-dlp, prefetch or log relay
    P.trackStart = function () { return Promise.resolve(); };
    P.ping = function () { return Promise.resolve(); };
    P.loadSegments = function () { return Promise.resolve(); };
    P.prefetch = function () { return undefined; };
    P.keepWarm = function () { return undefined; };
    P.ytdlpTick = function () { return undefined; };
    P.ytdlpSoon = function () { return undefined; };
    P.updateYtdlp = function () { return undefined; };
    P.sendLogs = function () { return this.emit({ ev: 'logs_error', msg: 'closed' }); };
    P.hello = function (m) {
        this.kinoInit();
        this.hl = typeof m.lang === 'string' && /^[a-z]{2}$/.test(m.lang) ? m.lang : null;
        this.gl = typeof m.region === 'string' && /^[A-Z]{2}$/.test(m.region) ? m.region : null;
        this.log('hello: app ' + (/^\d+(\.\d+){0,3}$/.test(String(m.app)) ? m.app : 'unknown') + ', lang ' + (this.hl || '-'));
        const clk = h.clockBehind((this.opts.now || Date.now)());
        this.clockSaid = clk;
        this.emit(Object.assign({ ev: 'hello', service: h.VERSION, caps: KINO_CAPS.concat(h.ID8 ? [] : ['live_test'], this.ram ? ['stream'] : []) }, clk ? { clock: clk } : {}));
        this.kino.manifests().catch(() => undefined);   // warm: the first page needs them
        const st = this.kino.stremio;
        st.fresh('app opened');
        return undefined;
    };
    // a play's place saved for good (stop, end, a new play): it goes up to the Stremio account soon
    const savePos = P.savePos;
    P.savePos = function (force) {
        const c = this.cur, p = this.positions(), was = c && p[c.id], own = this.ownPos;
        const r = savePos.apply(this, arguments), now = c && p[c.id];
        if (now && now !== was) {
            // nothing played since this play's last save (paused, then stopped hours later): no new "watched now", which
            // would win over what was watched on the TV meanwhile - here and, sent up, on the TV too
            if (was && !now.done && now.ms < 10000 && (was.done || was.ms >= 10000)) {   // (a play that never got going, or its first seconds: the place before stays)
                p[c.id] = was;
                this.kino.stremio.writePositions(p);
            } else if (own && own.id === c.id && Math.abs(own.ms - now.ms) < 1500) {
                if (was && was.at > own.at) p[c.id] = was; else now.at = own.at;
                this.kino.stremio.writePositions(p);
            } else this.ownPos = { id: c.id, ms: now.ms, at: now.at };
        }
        if (force && this.kino && this.kino.stremio) this.kino.stremio.soon();
        return r;
    };
    // (series: the app shows one episode per series in Continue watching, the newest, as Stremio does)
    P.sendPositions = function () {
        const p = this.positions(), ks = this.kinoInit().keys;
        this.emit({ ev: 'positions', items: Object.keys(p).sort((a, b) => p[b].at - p[a].at).map((id) => Object.assign({ id: id }, p[id], ks[id] && ks[id].t === 'ep' ? { series: ks[id].series } : {})) });
    };
    const onLine = P.onLine;
    P.onLine = function (line) {
        const k = this.kinoInit();
        let m;
        try { m = JSON.parse(line); } catch (e) { return onLine.call(this, line); }
        if (!m || typeof m !== 'object') return onLine.call(this, line);
        const id = typeof m.id === 'string' ? m.id : '';
        switch (m.cmd) {
        case 'auth': case 'auth_status': case 'sign_out': return this.emit(this.account.status());
        case 'feed': return k.feed(m.which);
        case 'search': return k.search(m.q);
        case 'playlists': return k.playlists();
        case 'playlist': return k.playlist(id);
        case 'related': return k.related(id);
        case 'trailer': return k.trailer(id);
        case 'stremio': k.stremio.fresh('app in front'); return k.stremio.send();   // (asked on connect and whenever the app comes to the front)
        case 'stremio_link': return k.stremio.link();
        case 'stremio_cancel': return k.stremio.cancel();
        case 'stremio_unlink': return k.stremio.unlink();
        case 'stremio_profile': return k.stremio.setProfile(m.id);
        case 'stremio_sync': return k.stremio.sync('asked');
        case 'stremio_addons': return k.stremio.setAddons(m.on === true);
        case 'live_test': return this.liveTestToggle();   // livetest.js
        case 'fresh': return k.fresh();
        case 'audio_lang': return this.kinoAudioLang(m.lang, m.now === true);
        case 'sound_level': return this.kinoSoundLevel(m.level, m.now === true);
        case 'thumb': return m.kind === 'poster' ? this.posterThumb(id) : this.thumb(id);
        case 'prefetch': return this.kinoPrefetch(id);
        case 'addons': return k.sendAddons();
        case 'addon_add': return k.addAddon(m.url);
        case 'addon_remove': return k.removeAddon(m.i);
        case 'addon_move': return k.moveAddon(m.i, m.by);
        case 'channels': case 'channel': case 'comments': case 'replies': case 'moments': case 'summary': case 'ask': case 'ask_chip':
        case 'library': case 'download': case 'remove': case 'auto_download': case 'ytdlp': case 'health': case 'avatar':
            return this.emit({ ev: 'error', cmd: m.cmd, msg: 'unknown cmd ' + m.cmd });
        default: return onLine.call(this, line);
        }
    };
    // a film playing (not paused): the picture work steps back for the decoder (one lane, no warm-up)
    P.filmPlaying = function () { return this.state === 'playing' && !this.paused; };
    // the queue a picture waits in: three at once, one at a time while a film plays
    P.thumbLane = function () { return this.filmPlaying() ? 0 : this.thumbN++ % this.thumbQ.length; };
    // a key's picture: the item's own image URL through thumb.js --url
    P.thumbData = async function (id) {
        const e = this.kinoInit().keys[id];
        if (!e || !e.img) throw new Error('no picture');
        const tdir = path.join(this.opts.cacheDir, 'thumbs'), tf = path.join(tdir, id + '.rgba');
        try { const b = fs.readFileSync(tf); if (b.length === 230400) return b; } catch (x) { /* not yet */ }
        const i = this.thumbLane();
        const p = this.thumbQ[i].then(() => this.thumbFetch(['--url', e.img], 230400));
        this.thumbQ[i] = p.catch(() => {});
        const data = await p;
        try { h.mkdirp(tdir); fs.chmodSync(tdir, 0o700); fs.writeFileSync(tf, data, { mode: 0o600 }); this.pruneThumbs(tdir); } catch (x) { this.log('thumb cache: ' + x.message); }
        return data;
    };
    // resting on a tile (the app asks after ~1 s): a film's or an episode's streams looked up, a series' episodes, so a
    // press starts or opens without that wait (both kept: STREAMS_MS, META_MS). Nothing is resolved or downloaded.
    P.kinoPrefetch = function (id) {
        const k = this.kinoInit(), e = k.keys[id];
        if (!e) return undefined;
        if (e.t === 'series') return k.episodeItems(id).catch(() => undefined);
        if (e.t !== 'movie' && e.t !== 'ep') return undefined;
        const height = h.qualityHeight(this.kinoQuality, h.readJson(this.opts.leaseFile));
        return k.streams(e, height, this.kinoAudio || 'orig').catch(() => undefined);
    };
    // pictures through one thumb.js --serve helper kept running (a Node start costs a few hundred ms on the head unit,
    // once per picture before); it stops after a minute without work, starts again with a new proxy setting, and the
    // one-helper-per-picture way is kept for when it cannot run
    const thumbOnce = P.thumbFetch;
    P.thumbFetch = function (args, bytes) {
        if (this.opts.thumbServe === false) return thumbOnce.call(this, args, bytes);
        return this.thumbAsk(args, bytes).catch((e) => {
            if (!e.worker) throw e;
            this.log('thumb helper: ' + e.message + ' (one per picture instead)');
            return thumbOnce.call(this, args, bytes);
        });
    };
    P.thumbAsk = function (args, bytes) {
        const env = JSON.stringify(this.proxyEnv());
        if (this.thumbW && this.thumbW.env !== env) this.thumbW.stop();
        const w = this.thumbW || (this.thumbW = this.thumbWorker(env));
        return new Promise((resolve, reject) => {
            const n = ++w.n;
            const timer = setTimeout(() => { delete w.wait[n]; reject(new Error('thumb: no answer in 15 s')); }, 15000);
            w.wait[n] = { bytes: bytes, done: (e, b) => { clearTimeout(timer); delete w.wait[n]; if (e) reject(e); else resolve(b); } };
            w.idle();
            try { w.child.stdin.write(JSON.stringify({ n: n, args: args }) + '\n'); } catch (x) { w.fail(x.message); }
        });
    };
    P.thumbWorker = function (env) {
        const child = this.spawnFetchUid(this.opts.thumbCmd, ['--serve'], true);
        // below the player in the processor's queue (nice 10): ytdec and the fetcher go first when both want it
        if (child.pid && this.opts.thumbNice !== false) {
            try { cp.execFile('renice', ['-n', '10', '-p', String(child.pid)], { timeout: 3000 }, () => {}); } catch (x) { /* no renice: as it is */ }
        }
        const w = { child: child, env: env, n: 0, wait: {}, buf: Buffer.alloc(0), head: null, idleT: null };
        const werr = (m) => { const e = new Error(m); e.worker = true; return e; };
        w.fail = (m) => {
            if (this.thumbW === w) this.thumbW = null;
            clearTimeout(w.idleT);
            Object.keys(w.wait).forEach((k) => w.wait[k].done(werr(m)));
        };
        w.stop = () => { w.fail('stopped'); try { child.stdin.end(); } catch (x) { /* gone */ } setTimeout(() => { try { child.kill('SIGKILL'); } catch (x) { /* gone */ } }, 2000); };
        w.idle = () => { clearTimeout(w.idleT); w.idleT = setTimeout(() => { if (!Object.keys(w.wait).length) w.stop(); else w.idle(); }, 60000); };
        child.on('error', (e) => w.fail(e.message));
        child.on('close', (code, sig) => w.fail('exit ' + (sig || code)));
        child.stdin.on('error', (e) => w.fail(e.message));
        child.stderr.on('data', () => {});
        child.stdout.on('data', (c) => {
            w.buf = Buffer.concat([w.buf, c]);
            for (;;) {
                if (!w.head) {
                    const i = w.buf.indexOf(10);
                    if (i < 0) return;
                    try { w.head = JSON.parse(w.buf.slice(0, i).toString('utf8')); } catch (x) { w.head = null; }
                    w.buf = w.buf.slice(i + 1);
                    if (!w.head) continue;
                    if (w.head.error !== undefined) { const r = w.wait[w.head.n], msg = String(w.head.error); w.head = null; if (r) r.done(new Error('thumb: ' + msg)); continue; }
                    if (!(w.head.bytes >= 0 && w.head.bytes <= 4e6)) { w.head = null; continue; }
                }
                if (w.buf.length < w.head.bytes) return;
                const b = w.buf.slice(0, w.head.bytes), r = w.wait[w.head.n];
                w.buf = w.buf.slice(w.head.bytes);
                w.head = null;
                if (r) { if (b.length === r.bytes) r.done(null, b); else r.done(new Error('thumb: ' + b.length + ' bytes, not ' + r.bytes)); }
            }
        });
        return w;
    };
    // a title's poster: 200x300 RGBA (thumb.js --poster), cached beside the 16:9 ones
    P.posterThumb = async function (id) {
        const data = await this.posterData(id);
        if (data) this.emit({ ev: 'thumb', id: id, kind: 'poster', w: 200, h: 300, rgba: data.toString('base64') });
        return undefined;
    };
    // its RGBA: from the cache, else fetched and kept (null: none)
    P.posterData = async function (id) {
        const e = this.kinoInit().keys[id], POSTER = 240000;
        if (!e || !e.pimg) return null;
        const tdir = path.join(this.opts.cacheDir, 'thumbs'), tf = path.join(tdir, id + '.p.rgba');
        let data = null;
        try { const b = fs.readFileSync(tf); if (b.length === POSTER) data = b; } catch (x) { /* not yet */ }
        if (!data) {
            const i = this.thumbLane();
            const p = this.thumbQ[i].then(() => this.thumbFetch(['--poster', e.pimg], POSTER));
            this.thumbQ[i] = p.catch(() => {});
            try { data = await p; } catch (x) { this.log('poster ' + id + ': ' + x.message); return null; }
            try { h.mkdirp(tdir); fs.chmodSync(tdir, 0o700); fs.writeFileSync(tf, data, { mode: 0o600 }); this.pruneThumbs(tdir); } catch (x) { this.log('thumb cache: ' + x.message); }
        }
        return data;
    };
    // play <key>: its streams first (a quality restart of the same play keeps them, ranked again for the new height)
    const play = P.play;
    P.play = async function (id, rect, fill, at, quality, skip, restore, noUpscale, next, subs) {
        const k = this.kinoInit(), e = k.keys[id];
        if (!e || (e.t !== 'movie' && e.t !== 'ep')) return this.emit({ ev: 'error', msg: 'not playable' });
        const height = h.qualityHeight(quality, h.readJson(this.opts.leaseFile));
        const ask = this.kinoAsk = {};
        // the player shows "Preparing" at once, while the addons are asked (the daemon's own state follows)
        if (!restore) this.emit({ ev: 'state', state: 'preparing', pct: 0, id: id, title: e.label || e.name, buffering: false });
        let cands;
        this.kinoQuality = quality;
        for (let n = 0; ; n++) {   // (just after the car's start the internet is not there yet: asked again, twice)
            try { cands = await k.streams(e, height, this.kinoAudio || 'orig'); } catch (x) { cands = []; this.log('kino: streams: ' + x.message); }
            const w = cands.why;
            if (cands.length || n >= 2 || !w || !w.asked || w.failed < w.asked || this.kinoAsk !== ask) break;
            await new Promise((r) => setTimeout(r, this.opts.streamsRetryMs || 4000));
            if (this.kinoAsk !== ask) return undefined;
        }
        // a language switch the playing file already has: that file again (its other track)
        const keep = restore && this.kinoKeep && this.kinoKeep.id === id ? cands.findIndex((c) => c.url === this.kinoKeep.url) : -1;
        if (keep > 0) cands.unshift(cands.splice(keep, 1)[0]);
        this.kinoKeep = null;
        if (this.kinoAsk !== ask) return undefined;   // another play meanwhile
        if (!cands.length) {
            const msg = noStreamMsg(cands.why);
            this.log('kino: no stream for ' + id + ': ' + msg);
            await this.stop(null);   // (what played before: the player shows this title now)
            if (this.kinoAsk !== ask) return undefined;
            this.cur = null;
            this.restart = null;
            // the state too: with the error alone the player stayed at "Preparing 0 %" (until 0.1.20)
            this.state = 'error';
            this.emit({ ev: 'state', state: 'error', pct: 0, id: id, title: e.label || e.name, buffering: false });
            return this.emit({ ev: 'error', msg: msg });
        }
        this.log('kino: ' + cands.length + ' streams for ' + id + ' at ' + height + 'p; first from ' + cands[0].addon);
        this.kinoSrc = { id: id, cands: cands, i: 0, title: e.label || e.name, lang: this.kinoAudio || 'orig', avail: cands.avail || [], langs: cands.langs || [] };
        this.kinoQualities();
        this.kinoLangs();
        const r = play.call(this, id, rect, fill, at, quality, skip, restore, noUpscale, next, subs);
        this.kinoIntroSaid = null;
        if (e.t === 'ep') this.kinoIntroKnown(id);
        if (e.t === 'ep') {   // the episode list too (a play from Library or Continue watching never opened it)
            const go = () => k.prefetchNext(id, height);
            setTimeout(() => (k.episodes[e.series] ? go() : k.episodeItems(e.series).then(go, () => undefined)), 20000);
        }
        return r;
    };
    // ---- Skip intro (intro.js): kinofetch.py's fp.bin of an episode played from its start is compared with the
    // series' earlier episodes (their fingerprints kept in state/kino-intros.json: INTRO_KEEP per series, INTRO_SERIES
    // series); an intro found is said {ev: intro, id, from, to} (seconds) and kept for the episode
    const INTRO_KEEP = 3, INTRO_SERIES = 12, FP_MAX = 3600 * intro.BANDS;
    // a stop while the addons are still asked: that start ends there
    const stopAll = P.stop;
    P.stop = function (reason) { if (reason) this.kinoAsk = null; return stopAll.apply(this, arguments); };
    P.kinoIntros = function () {
        const k = this.kinoInit();
        if (!this.introsDb) {
            const j = k.read(path.join(k.dir, 'kino-intros.json'), null);
            this.introsDb = j && typeof j === 'object' && j.series && j.eps ? j : { series: {}, eps: {} };
        }
        return this.introsDb;
    };
    P.kinoIntrosSave = function () {
        const k = this.kinoInit(), db = this.kinoIntros();
        const ss = Object.keys(db.series).sort((a, b) => Math.max.apply(null, db.series[b].map((x) => x.t)) - Math.max.apply(null, db.series[a].map((x) => x.t)));
        ss.slice(INTRO_SERIES).forEach((s) => { delete db.series[s]; });
        const es = Object.keys(db.eps).sort((a, b) => db.eps[b].t - db.eps[a].t);
        es.slice(300).forEach((x) => { delete db.eps[x]; });
        k.write(path.join(k.dir, 'kino-intros.json'), db);
    };
    P.kinoIntroKnown = function (id) {
        const x = this.kinoIntros().eps[id];
        if (x && !x.none) { this.kinoIntroSaid = id; this.emit({ ev: 'intro', id: id, from: x.from, to: x.to }); }
    };
    P.kinoFp = function (id, c, m) {
        const k = this.kinoInit(), e = k.keys[id];
        if (!e || e.t !== 'ep' || !e.series || !c || !c.dir) return;
        const buf = h.readFetchFile(path.join(c.dir, 'fp.bin'), (n) => n > 0 && n <= FP_MAX && n % intro.BANDS === 0);
        if (!buf) return;
        const db = this.kinoIntros(), mine = (db.series[e.series] || []).filter((x) => x.ep !== id), secs = buf.length / intro.BANDS / intro.FPS;
        if (this.kinoIntroSaid !== id && !(db.eps[id] && !db.eps[id].none) && mine.length && secs >= 60) {
            const r = intro.findAny(buf, mine.map((x) => Buffer.from(x.fp, 'base64')));
            // (a stretch still running at the end of what is measured: wait for more, or its end would be cut short)
            if (r && r.to < secs - 3) {
                db.eps[id] = { from: r.from, to: r.to, t: Date.now() };
                this.kinoIntroSaid = id;
                this.log('kino: intro of ' + id + ' at ' + r.from + '-' + r.to + ' s (' + r.len + ' s alike, ' + Math.round(r.ratio * 100) + '%, ' + r.agree + ' of ' + mine.length + ' agree)');
                this.emit({ ev: 'intro', id: id, from: r.from, to: r.to });
                this.kinoIntrosSave();
            }
        }
        // this episode's fingerprint kept for the next ones (from 2 minutes measured; the newest INTRO_KEEP)
        if (secs >= 120) {
            db.series[e.series] = mine.concat({ ep: id, fp: buf.toString('base64'), t: Date.now() }).slice(-INTRO_KEEP);
            this.kinoIntrosSave();
        }
    };
    // the source goes to kinofetch.py on its stdin (first line), never through a file or the log
    const spawnJob = P.spawnJob;
    P.spawnJob = function (job) {
        if (job[0] !== 'fetch') return spawnJob.call(this, job);
        const s = this.kinoSrc, id = job[job.length - 2];
        const dd = job.indexOf('--');
        const ke = this.kinoInit().keys[id];
        job = job.slice(0, dd).concat(['--src-stdin', '--lang', this.hl || 'en'], this.kinoSound ? ['--sound', this.kinoSound] : [],
            ke && ke.t === 'ep' ? ['--fingerprint'] : [], job.slice(dd));   // (an episode: its first minutes measured for Skip intro)
        const child = spawnJob.call(this, job);
        const c = s && s.id === id ? s.cands[s.i] : null;
        try { child.stdin.write(JSON.stringify(c ? { url: c.url, headers: c.headers, title: s.title, lang: s.lang } : {}) + '\n'); } catch (x) { /* it died: close says */ }
        return child;
    };
    // a file the car cannot decode: the next stream at once (before playback starts)
    const fetchVideo = P.fetchVideo;
    P.fetchVideo = function (id, dir, how, at) {
        return fetchVideo.call(this, id, dir, how, at).catch((e) => {
            const s = this.kinoSrc;
            if (/^unsupported:/.test(e.message) && s && s.id === id && s.i + 1 < s.cands.length) {
                this.log('kino: stream ' + (s.i + 1) + ' of ' + s.cands.length + ' ' + e.message + ' - the next one');
                s.i++;
                this.kinoQualities();
                this.kinoLangs();
                return this.fetchVideo(id, dir, how === 'again' ? 'again' : undefined, at);
            }
            throw e;
        });
    };
    // the player's quality list: the heights this title's streams offer, and the one playing (0: its label does not say)
    P.kinoQualities = function () {
        const s = this.kinoSrc, c = s && s.cands[s.i];
        if (s) this.emit({ ev: 'qualities', id: s.id, list: s.avail, cur: c && c.res ? String(c.res === 576 ? 480 : c.res) : null });
    };
    // the player's language list: what the streams' labels name and the tracks the playing file has; the one heard
    P.kinoLangs = function () {
        const s = this.kinoSrc, c = s && s.cands[s.i], cur = this.cur && this.cur.id === (s && s.id) ? this.cur : null;
        if (!s) return;
        const list = s.langs.slice();
        ((cur && cur.audios) || []).forEach((l) => { if (list.indexOf(l) < 0) list.push(l); });
        const named = c ? c.langs.filter((l) => l !== 'multi') : [];
        const heard = cur && cur.audio ? cur.audio : named.length === 1 ? named[0] : null;
        this.emit({ ev: 'langs', id: s.id, list: list, cur: heard, pref: this.kinoAudio || 'orig', tracks: (cur && cur.audios) || [] });
    };
    // the sound language asked for (the app's Audio setting, on connect and on a change): the playing title again
    // from where it is when it changes, in that language (the same file when it has that track)
    P.kinoAudioLang = function (lang, now) {
        lang = /^(orig|[a-z]{2})$/.test(String(lang)) ? String(lang) : 'orig';
        const was = this.kinoAudio || 'orig';
        this.kinoAudio = lang;
        const c = this.cur, s = this.kinoSrc;
        if (!now || lang === was || !c || c.stopped || !s || s.id !== c.id) return undefined;
        const cand = s.cands[s.i];
        this.kinoKeep = cand && (lang === 'orig' || (c.audios || []).indexOf(lang) >= 0) && (c.audios || []).length > 1 ? { id: c.id, url: cand.url } : null;
        this.log('kino: sound in ' + lang + (this.kinoKeep ? ' (the same file, its other track)' : ''));
        return this.refetch(this.kinoQuality, c.height);
    };
    // the app's Sound setting: off, steady (the level evened out), dialogue (and voices lifted) - kinofetch's -af. Told on
    // connect and on a change; now (a change while a film plays): the sound fetched again from where it is
    P.kinoSoundLevel = function (level, now) {
        level = ['steady', 'dialogue'].indexOf(String(level)) >= 0 ? String(level) : '';
        const was = this.kinoSound || '';
        this.kinoSound = level;
        const c = this.cur;
        if (!now || level === was || !c || c.stopped) return undefined;
        this.log('kino: sound ' + (level || 'as it is'));
        return this.refetch(this.kinoQuality, c.height);
    };
    // subtitles: the addons' (OpenSubtitles), in the app's language, kept in memory for this play
    P.fetchCaptions = function (id) {
        const c = this.cur, e = this.kinoInit().keys[id];
        if (!c || c.id !== id || !c.subs || !e || c.kinoSubs) return;
        c.kinoSubs = true;
        this.kino.subtitles(e, c.subs === '-' ? 'en' : c.subs).then((r) => {
            if (!r || this.cur !== c) return;
            c.captions = { lang: r.lang, kind: 'manual', cues: r.cues };
            this.log('captions: ' + r.cues.length + ' cues from an addon');
            this.sendCaptions();
        }).catch((x) => this.log('captions: ' + x.message));
    };
    P.loadCaptions = function (id) { return this.fetchCaptions(id); };

    // ---- rolling audio (kinofetch.py's audio.head.m4a, rewritten as playback nears its end)
    // a newer roll: the waiting player starts on it at once when it holds the place; a player near its file's end
    // switches now (else onTime does when it gets there)
    P.onHeadMore = function (ms) {
        const c = this.cur;
        if (!c) return undefined;
        this.fullReady = false;
        this.head = { ms: ms };
        if (!this.ticking || this.switching || this.replayingNow()) return undefined;
        const from = c.audioFrom || 0, margin = this.opts.headMarginMs;
        if (this.headWait) {
            if (this.elapsed >= from && this.elapsed < ms - margin) {
                this.log('audio: roll to ' + ms + ' holds ' + this.elapsed + ': playing on');
                this.headWait = false;
                this.stoppedAt = this.elapsed;
                this.checkBuffering();
                if (!this.paused) return this.replayAt('audio roll');
            }
            return undefined;
        }
        if (!this.paused && this.headFile && this.elapsed > (this.headPlaying || 0) - (this.opts.rollSwitchMs || 25000)) return this.switchHead();
        return undefined;
    };
    // the newest audio.head.m4a on the live connection, at the clock (as RideTube's head -> full switch)
    P.switchHead = async function () {
        const gen = this.gen, c = this.cur, upto = this.head ? this.head.ms : 0;
        if (!c || this.switching || upto <= (this.headPlaying || 0)) return undefined;
        this.switching = true;
        this.sawPlay = false;
        this.log('audio: roll at ' + this.elapsed + ' (file to ' + (this.headPlaying || 0) + ' -> ' + upto + ')');
        const held = Date.now() - this.lastTickAt > this.opts.tickGapMaxMs;
        let target;
        try {
            await this.audio.replay(path.join(c.dir, 'audio.head.m4a'));
            this.headFile = true;
            this.headPlaying = upto;
            if (gen !== this.gen) return undefined;
            target = held ? this.elapsed : this.elapsed + (Date.now() - this.lastTickAt);
            await this.audio.seek(target);
        } catch (e) {
            if (gen !== this.gen) return undefined;
            this.switching = false;
            return this.failPlayback('audio roll: ' + e.message);
        }
        if (gen !== this.gen) return undefined;
        this.switching = false;
        this.elapsed = target;
        this.lastTickAt = Date.now();
        this.settle = { ms: target, until: Date.now() + 3000 };
        if (this.paused) await this.hold(target);
        this.checkBuffering();
        // the whole audio.m4a came while this roll switched (onFullAudio returns then): switch to it now, else the
        // player runs past this roll's end and waits for a switch nothing asks for (iDrive 8, where a roll is a new
        // playlist and takes a moment; possible on a slow iDrive 7 too)
        if (this.fullReady && this.head && !this.paused) {
            this.log('audio: audio.m4a came during the roll: switching to it');
            return this.onFullAudio();
        }
        return undefined;
    };
    const startAudio = P.startAudio;
    P.startAudio = function (file, gen) {
        const p = startAudio.call(this, file, gen);
        this.headPlaying = this.headFile && this.head ? this.head.ms : 0;
        return p;
    };
    const waitFull = P.waitFull;
    P.waitFull = async function (ms) {
        // the fetcher makes the next roll once it is told the place; while waiting no tick tells it, and the last one told
        // can be up to a second old (with the test's 10x clock 10 s: it waited for ever, 1 in some CI runs)
        this.feedPos(ms, true);
        const r = await waitFull.call(this, ms);
        // a roll that already holds the place (it came while the player still had the older one): on at once
        if (this.headWait && this.head && this.head.ms > (this.headPlaying || 0)) this.onHeadMore(this.head.ms);
        return r;
    };
    const onTime = P.onTime;
    P.onTime = function (v) {
        if (this.ticking && v && v.total > 1 && this.head && !this.fullReady && this.headFile && !this.switching && !this.paused && !this.headWait &&
            !this.replayingNow() && !this.tickWaiter && this.head.ms > (this.headPlaying || 0) + 5000 &&
            v.elapsed >= (this.headPlaying || 0) - (this.opts.rollSwitchMs || 25000)) {
            this.elapsed = v.elapsed;
            this.lastTickAt = Date.now();
            this.switchHead().catch((e) => this.log(e));
            return undefined;
        }
        return onTime.call(this, v);
    };
    // a seek outside the sound fetched (far ahead, or before the roll's real sound): everything again from there
    const seek = P.seek;
    P.seek = function (ms) {
        const c = this.cur;
        ms = Math.max(0, Math.floor(Number(ms) || 0));
        if (c && c.stream && !this.waiting() && (this.state === 'playing' || this.state === 'paused') && this.ticking) {
            const ahead = this.fetchedMs !== Infinity && ms > this.fetchedMs + this.opts.streamJumpMs;
            const before = ms + 1000 < (c.audioFrom || 0);
            if ((this.head && (ahead || before)) || (!this.head && before)) return this.restartAt(ms, ahead ? 'seek ahead' : 'seek back');
        }
        return seek.call(this, ms);
    };
    P.restartAt = async function (ms, why) {
        const c = this.cur, gen = this.gen;
        if (this.total) ms = Math.min(ms, Math.max(0, this.total - 1000));
        this.log('kino: ' + why + ' to ' + ms + ': the file again from there');
        this.elapsed = ms;
        this.lastTickAt = Date.now();
        this.ytdecSeek(ms);
        c.audioFrom = ms;
        this.fullReady = false;
        this.head = { ms: 0 };
        this.fetchedMs = ms;
        if (!this.headWait) await this.waitFull(ms);
        if (gen !== this.gen) return undefined;
        await this.stopFetch();
        if (gen !== this.gen || this.cur !== c) return undefined;
        ['video.h264', 'video.h264.part', 'index.bin'].forEach((f) => { try { fs.unlinkSync(path.join(c.vdir, f)); } catch (e) { /* none */ } });
        this.checkBuffering();
        return this.fetchVideo(c.id, c.dir, 'again', { ms: ms, videoOnly: false }).catch((e) => {
            if (gen === this.gen) return this.failPlayback('fetch: ' + e.message);
            return undefined;
        });
    };
    const outsideRam = P.outsideRam;
    P.outsideRam = function (ms) {
        const c = this.cur;
        if (c && this.fullReady && ms + 1000 < (c.audioFrom || 0)) return false;   // seek() restarts that one with the sound
        return outsideRam.call(this, ms);
    };
}

module.exports = { install: install, Kino: Kino, score: score, noStreamMsg: noStreamMsg, resOf: resOf, langsOf: langsOf, langScore: langScore, posterOf: posterOf, parseSubs: parseSubs, offers: offers, key: key, DEFAULT_ADDONS: DEFAULT_ADDONS, BAD_RE: BAD_RE };
