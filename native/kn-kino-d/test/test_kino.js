'use strict';
// SPDX-License-Identifier: GPL-3.0-or-later
// Kino end to end on a computer: ytd.js + kino.js with fake Stremio addons (local HTTP), the real kinofetch.py and
// ffmpeg, a fake ytdec, and a simulated BMW MediaPlayer that plays the audio files it is given at 10x speed (it reads
// their length from the MP4, ticks, and stops at a file's end as the car's does).   node test/test_kino.js
// Needs Node 18+, python3, ffmpeg and ffprobe on PATH.
// KINO_CAR=8: the same, on a stand-in iDrive 8 (test/id8/fake_car.js) set up as the G-series that played BeeMTube2:
// the daemon's iDrive 8 sound (audio8/), the way known to play (DynamicMediaPlayerTempMedia, BMW's item, the file
// where it is, started by position), the same 10x clock and files that end.
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const net = require('net');
const http = require('http');
const cp = require('child_process');
const CAR8 = process.env.KINO_CAR === '8';
process.env.MGU_KN_AUDIO = CAR8 ? '8' : '7';
const ytdjs = require('../ytd.js');
const kino = require('../kino.js');

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'kino-'));
const media = path.join(tmp, 'media');
const cache = path.join(tmp, 'cache');
const srcGen = path.join(tmp, 'src-gen');
const ytlog = path.join(tmp, 'ytdec.calls');
[media, cache, srcGen].forEach((d) => fs.mkdirSync(d));
['org_genivi_am_commandinterface_CommandControl.json', 'de_bmw_infotainment_entertainment_mediaplayer_MediaPlayer.json']
    .forEach((f) => fs.writeFileSync(path.join(srcGen, f), JSON.stringify({ name: f })));
process.env.FAKE_YTDEC_LOG = ytlog;
const which = (x) => cp.execSync('command -v ' + x, { shell: '/bin/sh' }).toString().trim();   // (the fetcher's env has no PATH)
const FF = which('ffmpeg'), PY = process.env.KINO_PYTHON || which('python3');   // the system's FFmpeg makes the test media
// the FFmpeg the fetcher runs (kn-ffmpeg's build in CI), else the system's
const FETCH_FF = process.env.KINO_FFMPEG || FF, FETCH_FP = process.env.KINO_FFPROBE || which('ffprobe');
const SPEED = 10;

// ---- media: a 100 s movie the car can play, one it cannot (4:4:4)
cp.execFileSync(FF, ['-v', 'error', '-y', '-f', 'lavfi', '-i', 'testsrc2=size=640x360:rate=24', '-f', 'lavfi', '-i', 'sine=frequency=440:sample_rate=48000',
    '-t', '100', '-c:v', 'libx264', '-preset', 'veryfast', '-bf', '3', '-x264-params', 'b-pyramid=normal', '-g', '48', '-pix_fmt', 'yuv420p', '-c:a', 'ac3', '-b:a', '192k', path.join(media, 'movie.mkv')]);
cp.execFileSync(FF, ['-v', 'error', '-y', '-f', 'lavfi', '-i', 'testsrc2=size=640x360:rate=24', '-t', '4', '-c:v', 'libx264', '-pix_fmt', 'yuv444p', '-an', path.join(media, 'bad.mkv')]);

// two episodes of 170 s with the same 40 s of music, at 20 s and at 45 s (Skip intro)
[['ep1', 1, 20], ['ep2', 2, 45]].forEach((x) => {
    const own = (d, k) => ['-f', 'lavfi', '-i', 'aevalsrc=0.3*sin(2*PI*(' + (300 + 150 * k) + '+80*sin(t*0.' + (k + 3) + '))*t)+0.06*random(' + k + '):d=' + d + ':s=48000'];
    cp.execFileSync(FF, ['-v', 'error', '-y', '-f', 'lavfi', '-i', 'testsrc2=size=320x180:rate=24:d=170'].concat(own(x[2], x[1]),
        ['-f', 'lavfi', '-i', 'aevalsrc=0.35*sin(2*PI*(220+55*floor(mod(t*2\\,8)))*t)+0.2*sin(2*PI*880*t)*lt(mod(t\\,1)\\,0.3)+0.1*sin(2*PI*(110+20*floor(mod(t\\,5)))*t):d=40:s=48000'],
        ['-f', 'lavfi', '-i', 'aevalsrc=0.25*sin(2*PI*(' + (200 + 900 * (x[1] % 2)) + '+120*sin(t*0.' + (x[1] + 1) + '))*t)*lt(mod(t\\,' + (x[1] + 2) + ')\\,1.3)+0.06*random(' + (x[1] + 9) + '):d=' + (130 - x[2]) + ':s=48000'], ['-filter_complex', '[1][2][3]concat=n=3:v=0:a=1[a]', '-map', '0:v', '-map', '[a]', '-c:v', 'libx264', '-preset', 'veryfast', '-g', '48', '-pix_fmt', 'yuv420p', '-c:a', 'ac3', path.join(media, x[0] + '.mkv')]));
});

// ---- fake addons + media, one local server: /a/... a catalog+meta addon, /s/... a stream addon, /m/<file> with Range
let port = 0, streamAsks = 0, catalogAsks = 0;
const metas = {
    movie: [{ id: 'tt0000001', type: 'movie', name: 'Test Movie', releaseInfo: '2024', genres: ['Drama'], imdbRating: '7.1', runtime: '100 min', background: 'https://example.invalid/b1.jpg' }],
    series: [{ id: 'tt0000002', type: 'series', name: 'Test Show', releaseInfo: '2020-', runtime: '22 min', poster: 'https://example.invalid/p2.jpg' }]
};
// ---- a fake Stremio account (stremio.js): the link sign-in under /link, the API under /stremio
const STREMIO = { reads: 0, puts: [], key: 'KEY123', lib: [] };
function fakeStremio(req, res, body) {
    const json = (o) => { res.writeHead(200, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(o)); };
    const u = req.url;
    if (u === '/link/api/v2/create?type=Create') return json({ result: { code: 'AB12', link: 'https://link.stremio.com?code=AB12', qrcode: '' } });
    if (u === '/link/api/v2/read?type=Read&code=AB12') return ++STREMIO.reads < 2 ? json({ error: { code: 0, message: 'not approved yet' } }) : json({ result: { authKey: STREMIO.key } });
    let b = {};
    try { b = JSON.parse(body || '{}'); } catch (e) { b = {}; }
    if (STREMIO.down) { res.statusCode = 502; return res.end('bad gateway'); }
    if (STREMIO.odd) return json({ error: { code: 7, message: 'certificate authority or auth session unknown' } });
    if (STREMIO.once && STREMIO.once--) return json({ error: { code: 1, message: 'Session does not exist' } });
    if (STREMIO.ahead) res.setHeader('Date', new Date(Date.now() + STREMIO.ahead).toUTCString());
    if (STREMIO.user) {   // an account with profiles
        const u2 = STREMIO.user;
        if (u === '/stremio/api/getUser' && b.authKey === STREMIO.key) return json({ result: { _id: 'u1', email: 'driver@example.com', premium_prefs: { user_profiles: u2 } } });
        if (u === '/stremio/api/premiumPrefs/authenticateProfile') return b.authKey === STREMIO.key && b.pin === '' && b.profileId === 'p2' ? json({ result: { authKey: STREMIO.pkey, user: { _id: 'p2', parent_id: 'u1' } } }) : json({ error: { code: 9, message: 'Incorrect pin' } });
        if (b.authKey === STREMIO.pkey) {
            if (u === '/stremio/api/datastoreGet') return json({ result: STREMIO.plib });
            if (u === '/stremio/api/datastorePut') { STREMIO.pputs.push(b.changes); return json({ result: { success: true } }); }
            if (u === '/stremio/api/getUser') return json({ result: { _id: 'p2', parent_id: 'u1', email: '' } });
        }
    }
    if (b.authKey !== STREMIO.key) return json({ error: { code: 1, message: 'Session does not exist' } });
    if (u === '/stremio/api/getUser') return json({ result: { email: 'driver@example.com', _id: 'u1' } });
    if (u === '/stremio/api/datastoreGet') return json({ result: STREMIO.lib });
    if (u === '/stremio/api/datastorePut') { STREMIO.puts.push(b.changes); return json({ result: { success: true } }); }
    if (u === '/stremio/api/addonCollectionGet') return json({ result: { addons: acctAddons || [{ transportUrl: 'http://127.0.0.1:' + port + '/a/manifest.json' }, { transportUrl: 'http://127.0.0.1:' + port + '/s/manifest.json' }, { transportUrl: 'https://example.invalid/no' }] } });
    if (u === '/stremio/api/logout') return json({ result: { success: true } });
    res.writeHead(404); return res.end();
}
let streamMode = '';
let acctAddons = null;
const server = http.createServer((req, res) => {
    const u = req.url;
    if (/^\/(link|stremio)\//.test(u)) { let body = ''; req.on('data', (x) => { body += x; }); req.on('end', () => fakeStremio(req, res, body)); return undefined; }
    const json = (o) => { res.writeHead(200, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(o)); };
    if (u === '/a/manifest.json') return json({ id: 'test.catalog', name: 'Test catalog', version: '1.0.0', types: ['movie', 'series'], idPrefixes: ['tt'], resources: ['catalog', 'meta'],
        catalogs: [{ type: 'movie', id: 'top', name: 'Popular', extra: [{ name: 'search' }, { name: 'skip' }] }, { type: 'series', id: 'top', name: 'Popular', extra: [{ name: 'search' }] },
            { type: 'movie', id: 'year', name: 'New', extra: [{ name: 'genre', isRequired: true }] }] });
    if (/^\/a\/catalog\/(movie|series)\/top\.json$/.test(u)) { res.writeHead(302, { Location: '/cdn' + u }); return res.end(); }   // as Cinemeta's
    if (/^\/cdn\/a\/catalog\/(movie|series)\/top\.json$/.test(u)) { catalogAsks++; return json({ metas: metas[u.split('/')[4]] }); }
    if (/^\/a\/catalog\/(movie|series)\/top\/search=/.test(u)) return json({ metas: metas[u.split('/')[3]] });
    if (u === '/a/meta/movie/tt0000001.json') return json({ meta: Object.assign({}, metas.movie[0], { trailerStreams: [{ title: 'Trailer', ytId: 'abcDEF12345' }], trailers: [{ source: 'zzz', type: 'Trailer' }] }) });
    if (u === '/a/meta/series/tt0000002.json') return json({ meta: Object.assign({}, metas.series[0], { videos: [
        { id: 'tt0000002:1:2', season: 1, episode: 2, name: 'Two', released: '2020-01-08T00:00:00.000Z' },
        { id: 'tt0000002:0:1', season: 0, episode: 1, name: 'Special', released: '2019-12-01T00:00:00.000Z' },
        { id: 'tt0000002:1:1', season: 1, episode: 1, name: 'One', released: '2020-01-01T00:00:00.000Z', thumbnail: 'https://example.invalid/e1.jpg' },
        { id: 'tt0000002:9:9', season: 9, episode: 9, name: 'Future', released: '2099-01-01T00:00:00.000Z' }] }) });
    if (u === '/s/manifest.json') return json({ id: 'test.streams', name: 'Test streams', version: '1.0.0', types: ['movie', 'series'], idPrefixes: ['tt'], resources: [{ name: 'stream', types: ['movie', 'series'], idPrefixes: ['tt'] }], catalogs: [] });
    if (/^\/s\/stream\//.test(u)) {
        streamAsks++;
        if (streamMode === 'down') { res.writeHead(503); return res.end(); }
        if (streamMode === 'none') return json({ streams: [] });
        if (streamMode === 'torrents') return json({ streams: [{ name: 'T', title: 'Test.720p.x264', infoHash: 'ab' }, { name: 'T', title: 'Test.1080p.x264', infoHash: 'cd' }] });
        const m = 'http://127.0.0.1:' + port + '/m/', epn = streamMode === 'intro' && /tt0000002(?::|%3A)1(?::|%3A)([12])\.json$/i.exec(u);
        if (epn) return json({ streams: [{ name: 'Test 720p', title: 'Test.Show.720p.x264.mkv', url: m + 'ep' + epn[1] + '.mkv' }] });
        return json({ streams: [
            { name: 'Test 4K', title: 'Test.Movie.2160p.HDR.HEVC.mkv', url: m + 'movie.mkv' },
            { name: 'Test 1080p', title: 'Test.Movie.1080p.BluRay.x264.mkv', url: m + 'bad.mkv' },
            { name: 'Test 1080p', title: 'Test.Movie.1080p.x264.mkv 💾 0.1 GB', url: m + 'movie.mkv' },
            { name: 'Test 720p', title: 'Test.Movie.720p.WEB-DL.x264.mkv', url: m + 'movie.mkv' },
            { name: 'Test 720p', title: 'Test.Movie.720p.FRENCH.x264.mkv \u{1F1EB}\u{1F1F7}', url: m + 'movie.mkv?fr' },
            { name: 'Torrent', title: 'Test.Movie.720p.x264', infoHash: 'abcd' }] });
    }
    const mm = /^\/m\/([\w.]+)(?:\?\w+)?$/.exec(u);
    if (mm && fs.existsSync(path.join(media, mm[1]))) {
        const f = path.join(media, mm[1]), size = fs.statSync(f).size;
        const r = /bytes=(\d+)-(\d*)/.exec(req.headers.range || '');
        const s = r ? Number(r[1]) : 0, e = r && r[2] ? Math.min(Number(r[2]), size - 1) : size - 1;
        res.writeHead(r ? 206 : 200, Object.assign({ 'Accept-Ranges': 'bytes', 'Content-Length': e - s + 1, 'Content-Type': 'video/x-matroska' }, r ? { 'Content-Range': 'bytes ' + s + '-' + e + '/' + size } : {}));
        if (req.method === 'HEAD') return res.end();
        return fs.createReadStream(f, { start: s, end: e }).pipe(res).on('error', () => undefined);
    }
    res.writeHead(404); return res.end();
});

// ---- a simulated MediaPlayer (and CommandControl) over the fake someip
function mp4Ms(file) {
    const b = Buffer.alloc(65536), fd = fs.openSync(file, 'r');   // (the start only: the live test's file says it is 690 MB)
    fs.readSync(fd, b, 0, b.length, 0); fs.closeSync(fd);
    if (b.toString('latin1', 0, 4) === 'RIFF') return Math.round(b.readUInt32LE(40) * 1000 / b.readUInt32LE(28));
    const i = b.indexOf('mvhd');
    return Math.round(b.readUInt32BE(i + 20) * 1000 / b.readUInt32BE(i + 16));
}
const P = { file: null, dur: 0, pos: 0, playing: false, files: [], seeks: [] };
const subs = {};
let conns = [], nextConn = 20;
const emitState = (s) => setImmediate(() => subs.playerState && subs.playerState(s));
setInterval(() => {
    if (!P.playing || !subs.currentItemTime) return;
    P.pos = Math.min(P.dur, P.pos + 50 * SPEED);
    subs.currentItemTime({ elapsed: P.pos, total: P.dur });
    if (P.pos >= P.dur) { P.playing = false; emitState('PLAYER_STATE_STOP'); }
}, 50).unref();
const someip7 = {
    buildProxy: async () => ({
        init: async () => {},
        isAvailable: async () => true,
        subscribe: (s) => { subs[s.name] = s.onReceive; },
        getValue: async () => conns.slice(),
        callMethod: async (m, a) => {
            if (m === 'connect') { const id = nextConn++; conns.push({ mainConnectionID: id, sourceID: a.sourceID }); return { mainConnectionID: id, amError: 'E_OK' }; }
            if (m === 'disconnect') { conns = conns.filter((c) => c.mainConnectionID !== a.mainConnectionID); P.playing = false; return { amError: 'E_OK' }; }
            if (m === 'playFile') {
                P.file = a.path; P.dur = mp4Ms(a.path); P.pos = 0; P.playing = true;
                if (P.refuse && P.refuse.test(a.path)) { P.playing = false; setImmediate(() => subs.playbackErrorEvent({ error: 'ITEM_CORRUPTED' })); }
                P.files.push({ name: path.basename(a.path), dur: P.dur });
                emitState('PLAYER_STATE_PLAY');
                return { EntError: 'OK' };
            }
            if (m === 'setTime') { P.pos = Math.min(P.dur, a.newTimeElapsed); P.seeks.push(a.newTimeElapsed); return { EntError: 'OK' }; }
            if (m === 'sendButtonEvent') {
                if (a.button === 'STOP') { P.playing = false; emitState('PLAYER_STATE_STOP'); }
                if (a.button === 'PLAY' && P.file) { P.playing = true; emitState('PLAYER_STATE_PLAY'); }
                return { EntError: 'OK' };
            }
            return { EntError: 'OK' };
        }
    })
};

// iDrive 8: the stand-in car; its files and seeks kept where the iDrive 7 player keeps them (P), so the checks are the same
let car8 = null;
function someip8() {
    // our app as the car has it installed: its logging id makes the playlist item's id (KNB8 -> B8, the byte the car took)
    const home = path.join(tmp, 'oap', 'oap_12300', 'source');
    fs.mkdirSync(home, { recursive: true });
    fs.writeFileSync(path.join(home, 'package.json'), JSON.stringify({ name: 'kn_kino8', oapAppSettings: JSON.stringify({ loggingId: 'KNB8' }) }));
    fs.mkdirSync(path.join(tmp, 'oap', 'oap_12300', 'data'), { recursive: true });
    const { fakeCar } = require('./id8/fake_car.js');
    car8 = fakeCar({ start: 'pos', hbOk: (hb) => hb === 0, echo: false, listAfterStart: true,
        idOk: (id, inst) => id.length === 4 && id[1] === 0xb8 && id[0] === { DynamicMediaPlayerMedia: 0, DynamicMediaPlayerTempMedia: 3, DynamicMediaPlayerTempLumMedia: 4 }[inst],
        speed: SPEED, durOf: (name) => { try { return mp4Ms(name); } catch (e) { return 0; } } });
    car8.seeks = P.seeks;
    car8.onFile = (name) => P.files.push({ name: path.basename(name), dur: mp4Ms(name) });
    Object.defineProperty(P, 'pos', { get: () => car8.pos || 0, set: () => {} });
    car8.write(srcGen);
    return car8.sip;
}
const someip = CAR8 ? someip8() : someip7;
function client(sock) {
    return new Promise((resolve) => {
        const c = net.connect(sock, () => resolve(c));
        c.evs = [];
        let buf = '';
        c.on('data', (d) => { buf += d; let i; while ((i = buf.indexOf('\n')) >= 0) { c.evs.push(JSON.parse(buf.slice(0, i))); buf = buf.slice(i + 1); } });
        c.send = (o) => c.write(JSON.stringify(o) + '\n');
        c.waitFor = async (pred, ms) => {
            const end = Date.now() + (ms || 5000);
            for (;;) {
                const e = c.evs.find(pred);
                if (e) return e;
                if (Date.now() > end) throw new Error('timeout; last events ' + JSON.stringify(c.evs.slice(-4)).slice(0, 600));
                await sleep(25);
            }
        };
        c.clear = () => { c.evs.length = 0; };
    });
}

const results = [];
async function t(name, fn) {
    try { await fn(); results.push('ok   ' + name); } catch (e) { results.push('FAIL ' + name + '\n' + (e.stack || e)); }
}

async function main() {
    await new Promise((r) => server.listen(0, '127.0.0.1', r));
    port = server.address().port;
    const stateDir = path.join(tmp, 'state');
    fs.mkdirSync(stateDir);
    fs.writeFileSync(path.join(stateDir, 'kino-addons.json'), JSON.stringify([{ url: 'http://127.0.0.1:' + port + '/a/manifest.json' }, { url: 'http://127.0.0.1:' + port + '/s/manifest.json' }]));
    const logs = [];
    const d = new ytdjs.Daemon({
        someip: someip, srcGen: srcGen, ytdec: path.join(__dirname, 'fake_ytdec.js'), cacheDir: cache, logDir: tmp, sock: path.join(tmp, 'ctl.sock'), peerTheirs: path.join(tmp, 'tube-peer.sock'),
        watchdogMs: 4000, streamsRetryMs: 100, stateDir: stateDir, noSetuid: true, spare: false, resume: false, fetchRetryMs: [], ramDir: null,
        streamAheadMs: 40000, streamBehindMs: 15000, minFreeMb: 1,
        audio8: CAR8 ? { srcGen: srcGen, oapRoot: path.join(tmp, 'oap'), runDir: path.join(tmp, 'run'), oeDir: path.join(tmp, 'oe'), procDir: path.join(tmp, 'proc'),
            // (the unit up 60 s, the 150 s rule: only the app's hello lets the car be asked - audio8 appSeen)
            settleS: 150, appFloorS: 30, uptimeFile: (() => { const f = path.join(tmp, 'uptime'); fs.writeFileSync(f, '60.00 0.00\n'); return f; })(), known: true, noSetuid: true, playerWaitMs: 30, playerAfterMs: 30, dynWaitMs: 300, dynConnectMs: 300, dynListMs: 60, dynAutoMs: 120,
            dynStartWaitMs: 160, dynLookMs: 250, sdkGapMs: 0, replayAgainMs: 50 } : undefined,
        fetcher: [PY, '-I', path.join(__dirname, '..', 'kinofetch.py'), '--ffmpeg', FETCH_FF, '--ffprobe', FETCH_FP],
        ytRequest: (m, u, h, b, to) => ytdjs.ytRequest(m, u, h, b, to),
        stremioApi: 'http://127.0.0.1:' + port + '/stremio', stremioLink: 'http://127.0.0.1:' + port + '/link', addonHttpOk: true,
        log: (m) => { logs.push(m); if (process.env.KINO_LOG) console.log('  | ' + m); }
    });
    // as the service starts it (ytd.js's main: not awaited): on iDrive 8 the start ends only once the app said hello
    d.start().catch((e) => { console.error('start: ' + (e && e.stack || e)); });
    for (let i = 0; i < 400 && !fs.existsSync(d.opts.sock); i++) await sleep(25);
    const c = await client(d.opts.sock);
    c.send({ cmd: 'hello', app: '0.1.0', lang: 'en' });

    await t('hello: the Kino caps, no YouTube ones', async () => {
        const h = await c.waitFor((x) => x.ev === 'hello');
        assert.ok(h.caps.indexOf('kino') >= 0 && h.caps.indexOf('related') >= 0);
        assert.ok(h.caps.indexOf('download') < 0 && h.caps.indexOf('ask') < 0 && h.caps.indexOf('hist') < 0);
        c.send({ cmd: 'auth_status' });
        assert.strictEqual((await c.waitFor((x) => x.ev === 'auth')).state, 'signed_in');
    });
    let movie, show;
    await t('feed home / subs: the catalogs without a required extra, as shelves; a series tile opens as a list', async () => {
        c.send({ cmd: 'feed', which: 'home' });
        const f = await c.waitFor((x) => x.ev === 'feed' && x.which === 'home');
        assert.deepStrictEqual(f.shelves.map((s) => s.title), ['Popular \u00b7 Test catalog']);
        movie = f.shelves[0].items[0];
        assert.strictEqual(movie.title, 'Test Movie');
        assert.ok(/^[A-Za-z0-9_-]{11}$/.test(movie.id), 'an 11-character key');
        assert.strictEqual(movie.duration_s, 6000);
        assert.deepStrictEqual(movie.meta, ['\u2605 7.1']);
        assert.strictEqual(movie.channel, '2024 \u00b7 Drama');
        assert.strictEqual(movie.poster, true, 'drawn as a poster');
        c.send({ cmd: 'feed', which: 'subs' });
        show = (await c.waitFor((x) => x.ev === 'feed' && x.which === 'subs')).items[0];
        assert.strictEqual(show.pl, true);
        // asked again: the saved shelves at once, no second catalog request (fresh for CATALOG_MS)
        const asks = catalogAsks;
        c.clear();
        c.send({ cmd: 'feed', which: 'home' });
        const again = await c.waitFor((x) => x.ev === 'feed' && x.which === 'home');
        assert.ok(!again.partial && again.items[0].id === movie.id, 'the same shelves');
        await sleep(300);
        assert.strictEqual(catalogAsks, asks, 'no new catalog request');
        assert.ok(fs.existsSync(path.join(stateDir, 'kino-feeds.json')), 'kept on disk for the next start');
    });
    await t('search: every catalog that searches, interleaved', async () => {
        c.send({ cmd: 'search', q: 'test' });
        const r = await c.waitFor((x) => x.ev === 'results');
        assert.deepStrictEqual(r.items.map((i) => i.title), ['Test Movie', 'Test Show']);
    });
    let eps;
    await t('playlist: a series\' episodes in order, specials last, none not out yet; related: the next ones', async () => {
        c.send({ cmd: 'playlist', id: show.id });
        const p = await c.waitFor((x) => x.ev === 'playlist' && x.id === show.id);
        eps = p.items;
        assert.deepStrictEqual(eps.map((e) => e.title), ['S1 E1 \u00b7 One', 'S1 E2 \u00b7 Two', 'Special 1 \u00b7 Special']);
        c.send({ cmd: 'related', id: eps[0].id });
        const rel = await c.waitFor((x) => x.ev === 'related' && x.id === eps[0].id);
        assert.deepStrictEqual(rel.items.map((e) => e.title), ['S1 E2 \u00b7 Two', 'Special 1 \u00b7 Special']);
        assert.strictEqual(d.kino.keys[eps[0].id].img, 'https://example.invalid/e1.jpg');
        assert.strictEqual(d.kino.keys[eps[1].id].img, 'https://images.metahub.space/background/medium/tt0000002/img', 'no still: the series\' picture');
    });
    await t('prefetch: resting on a film looks its streams up once; two asks at once share one request', async () => {
        const before = streamAsks;
        c.send({ cmd: 'prefetch', id: movie.id });
        c.send({ cmd: 'prefetch', id: movie.id });
        await sleep(2500);
        assert.strictEqual(streamAsks - before, 1, 'one stream request: ' + (streamAsks - before));
    });
    await t('play: 4K/HEVC and torrents left out; the 1080p file the car cannot decode -> the 720p one; rolls of audio; ends', async () => {
        c.clear();
        P.files.length = 0;
        c.send({ cmd: 'play', id: movie.id, rect: '1280x720', quality: '1080' });
        await c.waitFor((x) => x.ev === 'state' && x.state === 'playing', 30000);
        assert.ok(logs.some((l) => /kino: stream 1 of 4 unsupported: video format yuv444p/.test(l)), 'the 1080p one was refused');
        const qs = c.evs.filter((x) => x.ev === 'qualities');
        assert.ok(qs.length >= 2, 'the quality list, again after the refused stream');
        assert.deepStrictEqual(qs[0].list, ['1080', '720'], 'what the streams offer (not the 4K one)');
        assert.strictEqual(qs[qs.length - 1].cur, '1080', 'the playing stream\'s height');
        const st = await c.waitFor((x) => x.ev === 'state' && (x.state === 'idle' || x.state === 'ended' || x.state === 'error'), 60000);
        assert.notStrictEqual(st.state, 'error', JSON.stringify(st));
        const names = P.files.map((f) => f.name + ':' + f.dur);
        assert.ok(P.files.filter((f) => f.name === 'audio.head.m4a').length >= 2, 'at least two rolls: ' + names);
        assert.ok(P.files.some((f) => f.name === 'audio.m4a' && Math.abs(f.dur - 100000) < 200) || P.files[P.files.length - 1].dur > 95000, 'the last file reaches the end: ' + names);
        assert.ok(logs.some((l) => /^audio: roll at /.test(l)), 'switched to a newer roll while playing');
        assert.ok(!logs.some((l) => /fault|TypeError|ReferenceError/.test(l)), logs.filter((l) => /fault|Error/.test(l)).join('\n'));
    });
    await t('a newer roll that comes before the film starts (a fast link) counts: the film does not stop at the first one\'s end', async () => {
        c.clear();
        const was = d.opts.startVideoMs;
        d.opts.startVideoMs = 39500;   // (the start waits until the second roll, at 38 s, is surely there)
        try {
            c.send({ cmd: 'play', id: movie.id, rect: '1280x720', quality: '720' });
            await c.waitFor((x) => x.ev === 'state' && x.state === 'playing', 30000);
            assert.ok(d.head === null || d.head.ms >= 38000, 'the newer one: ' + JSON.stringify(d.head));
            await c.waitFor((x) => x.ev === 'time' && x.elapsed > 12000, 10000);
        } finally { d.opts.startVideoMs = was; }
        c.send({ cmd: 'stop' });
        await c.waitFor((x) => x.ev === 'state' && x.state === 'idle');
    });
    await t('a newer roll said together with the first one: its length is kept (the film waited for ever at the first one\'s end)', async () => {
        c.clear();
        const fv = d.fetchVideo;
        d.fetchVideo = function () { return fv.apply(this, arguments).then((ms) => { this.onHeadMore(ms + 30000); return ms; }); };
        try {
            c.send({ cmd: 'play', id: movie.id, rect: '1280x720', quality: '720' });
            await c.waitFor((x) => x.ev === 'state' && x.state === 'playing', 30000);
            assert.ok(d.head === null || d.head.ms >= 38000, 'the newer one: ' + JSON.stringify(d.head));
        } finally { delete d.fetchVideo; }
        c.send({ cmd: 'stop' });
        await c.waitFor((x) => x.ev === 'state' && x.state === 'idle');
    });
    await t('a seek far ahead: the file again from there, the sound waits, then plays on from the new roll', async () => {
        c.clear();
        P.files.length = 0;
        P.seeks.length = 0;
        c.send({ cmd: 'play', id: movie.id, rect: '1280x720', quality: '720' });
        await c.waitFor((x) => x.ev === 'state' && x.state === 'playing', 30000);
        await sleep(800);
        c.send({ cmd: 'seek', ms: 80000 });
        await sleep(200);
        assert.ok(logs.some((l) => /kino: seek ahead to 80000/.test(l)), 'restarted');
        await c.waitFor((x) => x.ev === 'state' && x.state === 'playing' && !x.buffering && c.evs.indexOf(x) > 0 && P.pos >= 80000, 30000);
        assert.ok(P.seeks.some((s) => s >= 79000 && s <= 81000), 'the player was set to the seek: ' + P.seeks);
        const st = await c.waitFor((x) => x.ev === 'state' && (x.state === 'idle' || x.state === 'ended' || x.state === 'error'), 60000);
        assert.notStrictEqual(st.state, 'error', JSON.stringify(st));
    });
    await t('sound language: the labels\' languages listed; French asked: the French stream, from where it was', async () => {
        c.clear();
        c.send({ cmd: 'audio_lang', lang: 'orig' });
        c.send({ cmd: 'play', id: movie.id, rect: '1280x720', quality: '720' });
        await c.waitFor((x) => x.ev === 'state' && x.state === 'playing', 30000);
        const l0 = c.evs.filter((x) => x.ev === 'langs').pop();
        assert.deepStrictEqual(l0.list, ['fr'], 'what the labels name: ' + JSON.stringify(l0));
        assert.strictEqual(l0.pref, 'orig');
        assert.notStrictEqual(l0.cur, 'fr', 'the original: not the French dub first');
        await sleep(1500);
        c.clear();
        c.send({ cmd: 'audio_lang', lang: 'fr', now: true });
        await c.waitFor((x) => x.ev === 'langs' && x.cur === 'fr' && x.pref === 'fr', 30000);
        await c.waitFor((x) => x.ev === 'state' && x.state === 'playing', 30000);
        assert.ok(logs.some((l) => /kino: sound in fr/.test(l)), 'asked again in French');
        c.send({ cmd: 'stop' });
        await c.waitFor((x) => x.ev === 'state' && (x.state === 'idle' || x.state === 'ended'), 30000);
        c.send({ cmd: 'audio_lang', lang: 'orig' });
    });
    await t('Library and My series: what was played here', async () => {
        c.send({ cmd: 'feed', which: 'hist' });
        const f = await c.waitFor((x) => x.ev === 'feed' && x.which === 'hist');
        assert.deepStrictEqual(f.items.map((i) => i.title), ['Test Movie']);
    });
    await t('usage (the data meter): what the fetcher downloaded for the film, this month and since the start', async () => {
        c.send({ cmd: 'usage' });
        const u = await c.waitFor((x) => x.ev === 'usage');
        const size = fs.statSync(path.join(media, 'movie.mkv')).size;
        assert.ok(u.bytes > size * 0.2, 'about the film\'s bytes: ' + u.bytes + ' of ' + size);
        assert.strictEqual(u.trip, u.bytes, 'all of it since this start');
        assert.ok(/^\d{4}-\d\d$/.test(u.month), u.month);
    });
    await t('trailer: a movie\'s trailerStreams (a YouTube id), none for a series without; episodes: the series\' runtime', async () => {
        c.send({ cmd: 'trailer', id: movie.id });
        assert.strictEqual((await c.waitFor((x) => x.ev === 'trailer' && x.id === movie.id)).yt, 'abcDEF12345');
        c.send({ cmd: 'trailer', id: show.id });
        assert.strictEqual((await c.waitFor((x) => x.ev === 'trailer' && x.id === show.id)).yt, null);
        assert.strictEqual(eps[0].duration_s, 1320, '22 min');
    });
    await t('fresh (New episodes): the episode after the last one finished, out after the day it was watched; next: each series\' next episode', async () => {
        const p = d.positions();
        p[eps[0].id] = { ms: 1320000, total: 1320000, done: true, at: Date.parse('2020-01-03T20:00:00Z'), title: eps[0].title, duration_s: 1320 };
        delete p[eps[1].id];
        c.clear();
        c.send({ cmd: 'fresh' });
        let f = await c.waitFor((x) => x.ev === 'fresh');
        assert.deepStrictEqual(f.items.map((e) => e.title), ['S1 E2 \u00b7 Two'], 'out 2020-01-08, after the 3rd');
        assert.deepStrictEqual(f.next.map((e) => e.title), ['S1 E2 \u00b7 Two']);
        p[eps[0].id].at = Date.parse('2020-01-10T20:00:00Z');   // (watched after it was out: not new, still next)
        c.clear();
        c.send({ cmd: 'fresh' });
        f = await c.waitFor((x) => x.ev === 'fresh');
        assert.deepStrictEqual(f.items, []);
        assert.deepStrictEqual(f.next.map((e) => e.title), ['S1 E2 \u00b7 Two']);
        delete p[eps[0].id];
    });
    await t('Stremio: linked with a code (approved on a phone), the email; Continue watching taken from the account, Kino\'s newer progress sent, the watched field kept', async () => {
        const iso = (x) => new Date(x).toISOString(), soon = Date.now() + 60000;
        STREMIO.lib = [
            { _id: 'tt0000001', name: 'Test Movie', type: 'movie', removed: false, temp: false, _mtime: iso(soon), state: { timeOffset: 30000, duration: 100000, timesWatched: 0, flaggedWatched: 0, video_id: 'tt0000001', watched: null } },
            { _id: 'tt0000002', name: 'Test Show', type: 'series', removed: false, temp: false, _mtime: iso(soon), state: { timeOffset: 600000, duration: 1320000, timesWatched: 3, video_id: 'tt0000002:1:2', watched: 'tt0000002:1:2:5:eJyrrgUAAXUA+Q==' } },
            { _id: 'tt0000009', name: 'Other Movie', type: 'movie', removed: true, temp: true, poster: 'https://example.invalid/p9.jpg', _mtime: iso(soon - 5000), state: { timeOffset: 1200000, duration: 6000000, video_id: 'tt0000009' } },
            { _id: 'tt0000010', name: 'Never Played', type: 'movie', removed: false, _mtime: iso(soon), state: { timeOffset: 0, duration: 0, timesWatched: 0 } }];
        c.clear();
        c.send({ cmd: 'stremio' });
        assert.strictEqual((await c.waitFor((x) => x.ev === 'stremio')).state, 'signed_out');
        c.send({ cmd: 'stremio_link' });
        const code = await c.waitFor((x) => x.ev === 'stremio' && x.state === 'code');
        assert.strictEqual(code.code, 'AB12');
        assert.ok(/AB12/.test(code.link));
        const inn = await c.waitFor((x) => x.ev === 'stremio' && x.state === 'signed_in', 15000);
        assert.strictEqual(inn.email, 'driver@example.com');
        const synced = await c.waitFor((x) => x.ev === 'stremio' && x.state === 'signed_in' && typeof x.changed === 'number', 15000);
        assert.strictEqual(synced.changed, 4, 'the movie, the episode, the other movie; the ticks of one series');
        const p = d.positions(), e2 = eps[1].id;
        assert.strictEqual(p[movie.id].ms, 30000);
        assert.strictEqual(p[e2].ms, 600000);
        assert.strictEqual(p[e2].done, false);
        const other = Object.keys(d.kino.keys).find((k) => d.kino.keys[k].sid === 'tt0000009');
        assert.ok(other && p[other] && p[other].ms === 1200000, 'a title only the account had, with its name: ' + (other && d.kino.keys[other].name));
        assert.strictEqual(d.kino.keys[other].name, 'Other Movie');
        assert.ok(!Object.keys(d.kino.keys).some((k) => d.kino.keys[k].sid === 'tt0000010' && p[k]), 'nothing watched: not taken');
        assert.ok(c.evs.some((x) => x.ev === 'positions' && x.items.some((i) => i.id === movie.id && i.ms === 30000)), 'the app told');
        assert.ok(fs.readFileSync(path.join(tmp, 'state', 'stremio.json'), 'utf8').indexOf('KEY123') >= 0, 'the key kept');
        assert.ok(!logs.some((l) => l.indexOf('KEY123') >= 0), 'never in the log');
        // Kino plays on later: its progress goes up; the episode finished here
        p[movie.id] = Object.assign({}, p[movie.id], { ms: 50000, at: soon + 60000, from: undefined });
        p[e2] = Object.assign({}, p[e2], { ms: 1320000, done: true, at: soon + 60000, from: undefined });
        STREMIO.puts.length = 0;
        c.clear();
        c.send({ cmd: 'stremio_sync' });
        await c.waitFor((x) => x.ev === 'stremio' && typeof x.changed === 'number', 15000);
        const put = [].concat(...STREMIO.puts);
        const pm = put.find((x) => x._id === 'tt0000001'), ps = put.find((x) => x._id === 'tt0000002');
        assert.ok(pm && pm.state.timeOffset === 50000 && pm.state.duration === 100000, JSON.stringify(pm));
        assert.strictEqual(pm._mtime, iso(soon + 60000), 'when it was watched');
        assert.ok(ps && ps.state.timeOffset === 0 && ps.state.timesWatched === 4 && ps.state.video_id === 'tt0000002:1:2', JSON.stringify(ps));
        assert.strictEqual(ps.state.watched, 'tt0000002:1:2:5:eJyrrgUAAXUA+Q==', 'the watched field untouched');
        assert.ok(!put.some((x) => x._id === 'tt0000009'), 'what Kino did not change is not sent');
        c.send({ cmd: 'diag' });
        const dg = (await c.waitFor((x) => x.ev === 'diag', 10000)).lines.join('\n');
        assert.ok(/Stremio: linked \(d\*\*\*@example\.com\), last sync 0 min ago, addons from the account/.test(dg), dg.slice(0, 600));
        c.send({ cmd: 'stremio_unlink' });
        assert.strictEqual((await c.waitFor((x) => x.ev === 'stremio' && x.state === 'signed_out')).email, null);
        assert.ok(fs.readFileSync(path.join(tmp, 'state', 'stremio.json'), 'utf8').indexOf('KEY123') < 0, 'the key gone');
        [movie.id, e2, other].forEach((k) => { delete p[k]; });
    });
    await t('Stremio stays linked: no answer, an odd error, one refusal, the key not written at each sync; two refusals sign out', async () => {
        const st = d.kino.stremio, file = path.join(tmp, 'state', 'stremio.json');
        STREMIO.lib = [];
        st.authKey = 'KEY123'; st.save();
        await st.sync('test');   // (the first one learns the email, and keeps it)
        const m0 = fs.statSync(file).ino;
        await st.sync('test');
        assert.strictEqual(fs.statSync(file).ino, m0, 'a sync does not write the key again');
        STREMIO.down = true; await st.sync('test'); STREMIO.down = false;
        assert.ok(st.authKey === 'KEY123' && st.retryT && /Still linked/.test(st.error), st.error);
        STREMIO.odd = true; await st.sync('test'); STREMIO.odd = false;
        assert.ok(st.authKey === 'KEY123' && st.retryT && st.fails === 2, 'an "auth" in the text is no sign-out');
        STREMIO.once = 1; await st.sync('test');
        assert.strictEqual(st.authKey, 'KEY123', 'refused once, then getUser answers');
        await st.sync('test');
        assert.ok(!st.error && !st.retryT && st.fails === 0, 'well again');
        STREMIO.key = 'OTHER'; await st.sync('test'); STREMIO.key = 'KEY123';
        assert.ok(st.authKey === null && /signed this car out/.test(st.error));
        assert.ok(fs.readFileSync(file, 'utf8').indexOf('KEY123') < 0);
    });
    await t('Stremio, from the TV to the car: the next episode waiting (no length), one episode per series sent, a paused film left alone, a clock that is off', async () => {
        const iso = (x) => new Date(x).toISOString(), st = d.kino.stremio, p = d.positions(), e1 = eps[0].id, e2 = eps[1].id, T = Date.now();
        const item = (at, vid, off, dur) => ({ _id: 'tt0000002', name: 'Test Show', type: 'series', removed: false, temp: false, _mtime: iso(at), state: { timeOffset: off, duration: dur, timesWatched: 1, video_id: vid } });
        const last = () => c.evs.filter((x) => x.ev === 'positions').pop().items;
        st.authKey = 'KEY123';
        try {
            // half of E1 in the car; E1 finished on the TV: Stremio waits at E2
            p[e1] = { ms: 700000, total: 1320000, done: false, at: T - 3600000, title: 'E1' };
            STREMIO.lib = [item(T - 60000, 'tt0000002:1:2', 1, 0)];
            c.clear(); STREMIO.puts.length = 0;
            await st.sync('test');
            await c.waitFor((x) => x.ev === 'positions');
            const top = last()[0];
            assert.ok(top.id === e2 && top.ms === 1 && top.total > 0 && top.from === 'stremio' && top.duration_s === null && top.series, JSON.stringify(top));
            assert.strictEqual(last().find((x) => x.id === e1).series, top.series);
            assert.deepStrictEqual(d.kino.library(false).map((x) => x.id).filter((x) => x === e1 || x === e2), [e2], 'Library: the same one');
            assert.strictEqual(STREMIO.puts.length, 0, 'nothing sent back');
            // both episodes in the car, newer than the account: only the last one goes up
            p[e1] = { ms: 1320000, total: 1320000, done: true, at: T - 30000, title: 'E1' };
            p[e2] = { ms: 200000, total: 1320000, done: false, at: T - 20000, title: 'E2' };
            await st.sync('test');
            const put = [].concat(...STREMIO.puts);
            assert.ok(put.length === 1 && put[0].state.video_id === 'tt0000002:1:2' && put[0].state.timeOffset === 200000, JSON.stringify(put));
            // the car's clock 2 h ahead: watched on the TV just now (an hour "ago" for the car's last play) still comes
            STREMIO.ahead = -7200000;
            p[e2] = { ms: 200000, total: 1320000, done: false, at: Date.now() - 3600000, title: 'E2' };
            STREMIO.lib = [item(Date.now() - 7200000 - 60000, 'tt0000002:1:2', 900000, 1320000)];
            await st.sync('test');
            assert.strictEqual(p[e2].ms, 900000);
            assert.ok(Math.abs(p[e2].at - (Date.now() - 60000)) < 5000, 'in the car\'s time');
            STREMIO.ahead = 0;
            // paused in the car, watched on on the TV, then the car stops it: the TV's place stays
            const cur = d.cur, el = d.elapsed, tot = d.total, hd = d.head;
            d.cur = { id: e2, dir: tmp, title: 'E2', durationMs: 1320000 }; d.elapsed = 300000; d.total = 1320000; d.head = null; d.ownPos = null;
            d.savePos(true);
            const at = p[e2].at;
            await sleep(30);
            d.savePos(true);
            assert.strictEqual(p[e2].at, at, 'nothing played: not watched again');
            p[e2] = { ms: 1200000, total: 1320000, done: false, at: at + 1000, from: 'stremio' };
            d.savePos(true);
            assert.strictEqual(p[e2].ms, 1200000);
            assert.strictEqual(JSON.parse(fs.readFileSync(path.join(d.opts.cacheDir, 'positions.json'), 'utf8'))[e2].ms, 1200000);
            d.elapsed = 310000; d.savePos(true);
            assert.strictEqual(p[e2].ms, 310000, 'played on: the car\'s place');
            d.cur = cur; d.elapsed = el; d.total = tot; d.head = hd; d.ownPos = null;
            if (st.soonT) { clearTimeout(st.soonT); st.soonT = null; }
        } finally { STREMIO.ahead = 0; delete p[e1]; delete p[e2]; await st.unlink(); }
    });
    await t('watched episodes (state.watched): as Stremio writes it; ticked in the episode list, added to when one is finished here, never emptied', async () => {
        const w = require('../watched.js'), ids = [1, 2, 3, 4, 5, 6, 7, 8, 9].map((i) => 'tt2934286:1:' + i), F = 'tt2934286:1:5:5:eJyTZwAAAEAAIA==';   // (stremio-core's own example)
        assert.deepStrictEqual(w.decode(F, ids).map(Number), [1, 1, 1, 1, 1, 0, 0, 0, 0]);
        assert.strictEqual(w.encode(w.decode(F, ids), ids), F);
        assert.deepStrictEqual(w.decode(F, ['tt2934286:0:1'].concat(ids)).map(Number), [0, 1, 1, 1, 1, 1, 0, 0, 0, 0], 'a special added before');
        assert.deepStrictEqual(w.decode(w.add(F, ids, [ids[6]]), ids).map(Number), [1, 1, 1, 1, 1, 0, 1, 0, 0]);
        assert.strictEqual(w.add('tt1:9:9:7:eJyTZwAAAEAAIA==', ids, [ids[6]]), 'tt1:9:9:7:eJyTZwAAAEAAIA==', 'cannot be read: left as it is');
        assert.strictEqual(w.decode('x:1:!!', ids), null);
        const iso = (x) => new Date(x).toISOString(), st = d.kino.stremio, p = d.positions(), e1 = eps[0].id, e2 = eps[1].id, T = Date.now();
        const vids = ['tt0000002:0:1', 'tt0000002:1:1', 'tt0000002:1:2', 'tt0000002:9:9'], list = async () => { c.clear(); c.send({ cmd: 'playlist', id: show.id }); return (await c.waitFor((x) => x.ev === 'playlist')).items; };
        const item = (at, vid, off, watched2) => ({ _id: 'tt0000002', name: 'Test Show', type: 'series', removed: false, temp: false, _mtime: iso(at), state: { timeOffset: off, duration: 1320000, timesWatched: 1, video_id: vid, watched: watched2 } });
        st.authKey = 'KEY123';
        delete p[e1]; delete p[e2];
        try {
            STREMIO.lib = [item(T - 60000, 'tt0000002:1:2', 600000, w.encode([false, true, false, false], vids))];
            assert.strictEqual(await st.sync('test'), 2, 'a place and ticks');
            const ls = await list();
            assert.deepStrictEqual([ls[0].seen, ls[1].seen], [true, undefined]);
            assert.strictEqual(p[e2].ms, 600000);
            assert.strictEqual(await st.sync('test'), 0, 'nothing new');
            assert.ok(/newest: tt0000002:1:2 45%, 1 min ago: had it/.test(st.diag()), st.diag());
            // a play that never got going (0 s) neither hides nor overwrites the account's place
            p[e2] = { ms: 0, total: 1320000, done: false, at: T, title: 'E2' };
            STREMIO.puts.length = 0;
            await st.sync('test');
            assert.ok(p[e2].ms === 600000 && STREMIO.puts.length === 0, JSON.stringify(p[e2]));
            // E1 finished here: ticked there, and Stremio waits at E2
            STREMIO.lib = [item(T - 60000, 'tt0000002:1:1', 600000, null)];
            delete p[e2];
            p[e1] = { ms: 1320000, total: 1320000, done: true, at: T, title: 'E1' };
            await st.sync('test');
            const x = [].concat(...STREMIO.puts)[0].state;
            assert.deepStrictEqual(w.decode(x.watched, vids), [false, true, false, false]);
            assert.ok(x.video_id === 'tt0000002:1:2' && x.timeOffset === 1, JSON.stringify(x));
        } finally { delete p[e1]; delete p[e2]; STREMIO.lib = []; await st.unlink(); }
        assert.strictEqual((await list())[0].seen, undefined, 'unlinked: no ticks of the account');
    });
    await t('profiles of the account: listed, one picked (its own library, what the car watched sent there), a PIN said, its key ended: a new one', async () => {
        const iso = (x) => new Date(x).toISOString(), st = d.kino.stremio, p = d.positions(), T = Date.now(), e2 = eps[1].id;
        const mv = (off) => ({ _id: 'tt0000001', name: 'Test Movie', type: 'movie', removed: false, temp: false, _mtime: iso(T - 60000), state: { timeOffset: off, duration: 100000, timesWatched: 0 } });
        Object.assign(STREMIO, { user: { u1: { name: 'Main' }, p2: { name: 'Gies' }, p3: { name: 'Kid', hasPin: true } }, pkey: 'PKEY1', pputs: [], lib: [mv(30000)], plib: [] });
        delete p[movie.id];
        try {
            st.authKey = 'KEY123';
            await st.sync('asked');
            assert.strictEqual(p[movie.id].ms, 30000, 'the account\'s own');
            c.clear(); c.send({ cmd: 'stremio' });
            const s1 = await c.waitFor((x) => x.ev === 'stremio');
            assert.deepStrictEqual(s1.profiles.map((x) => [x.id, x.name, x.pin]), [['', 'Main', false], ['p2', 'Gies', false], ['p3', 'Kid', true]]);
            await st.setProfile('p3');
            assert.ok(/PIN/.test(st.error) && st.authKey === 'KEY123');
            p[e2] = { ms: 200000, total: 1320000, done: false, at: T, title: 'E2' };
            await st.setProfile('p2');
            assert.ok(st.authKey === 'PKEY1' && st.master === 'KEY123' && !st.error);
            assert.ok(!p[movie.id], 'the other library\'s place is gone');
            assert.strictEqual([].concat(...STREMIO.pputs)[0].state.timeOffset, 200000, 'what the car watched, sent to this one');
            STREMIO.plib = [mv(70000)];
            await st.sync('test');
            assert.strictEqual(p[movie.id].ms, 70000);
            const { Stremio } = require('../stremio.js'), again = new Stremio(d.kino, st.key);
            clearInterval(again.timer);
            assert.ok(again.authKey === 'PKEY1' && again.master === 'KEY123' && again.profile.name === 'Gies', 'kept over a restart');
            STREMIO.pkey = 'PKEY2'; await st.sync('test');
            assert.ok(st.authKey === 'PKEY2' && !st.error, 'a new key: ' + st.error);
            await st.setProfile('');
            assert.ok(st.authKey === 'KEY123' && st.master === null && p[movie.id].ms === 30000);
            assert.ok(!logs.some((l) => /KEY[12]/.test(l)), 'no key in the log');
        } finally { STREMIO.user = null; STREMIO.lib = []; delete p[movie.id]; delete p[e2]; await st.unlink(); }
    });
    await t('the account\'s addons come beside Kino\'s own (0.11.0 replaced them: no stream addon left); off or unlinked: only those go', async () => {
        const base = 'http://127.0.0.1:' + port, names = () => d.kino.addons.map((a) => a.url.replace(base, ''));
        const until = async (f) => { for (let i = 0; i < 200 && !f(); i++) await sleep(25); assert.ok(f(), names().join(' ')); };
        const own = ['/a/manifest.json', '/s/manifest.json'];
        acctAddons = [{ transportUrl: base + '/x/manifest.json' }, { transportUrl: base + '/a/manifest.json' }];   // (no stream addon in the account)
        const st = d.kino.stremio;
        st.authKey = 'KEY123';
        await st.sync('test');
        assert.deepStrictEqual(names(), own.concat('/x/manifest.json'));
        c.send({ cmd: 'stremio_addons', on: false });
        await until(() => names().join() === own.join());
        c.send({ cmd: 'stremio_addons', on: true });
        await until(() => names().length === 3);
        acctAddons = [{ transportUrl: base + '/a/manifest.json' }];
        await until(() => !st.syncing);
        await st.sync('test');
        assert.deepStrictEqual(names(), own, 'dropped by the account: gone here');
        acctAddons = null;
        await st.unlink();
        assert.deepStrictEqual(names(), own);
    });
    await t('no stream: an error that says why (it stayed at Preparing 0 %), asked again the next time; a stop ends the wait', async () => {
        const go = async (mode, re, asks) => {
            streamMode = mode;
            d.kino.cache = {};
            const n = streamAsks;
            c.clear();
            c.send({ cmd: 'play', id: movie.id, rect: '1280x720', quality: '720' });
            const e = await c.waitFor((x) => x.ev === 'error', 10000);
            assert.ok(re.test(e.msg), e.msg);
            const sts = c.evs.filter((x) => x.ev === 'state');
            assert.strictEqual(sts[sts.length - 1].state, 'error');
            assert.strictEqual(sts[sts.length - 1].id, movie.id);
            assert.strictEqual(streamAsks - n, asks);
        };
        await go('none', /have nothing for this title/, 1);
        await go('torrents', /2 streams found, but only torrents/, 1);
        await go('down', /did not answer \(http 503\)/, 3);
        d.opts.streamsRetryMs = 1000;
        c.clear();
        c.send({ cmd: 'play', id: movie.id, rect: '1280x720', quality: '720' });
        await sleep(300);
        c.send({ cmd: 'stop' });
        streamMode = '';
        await sleep(1500);
        assert.ok(!c.evs.some((x) => x.ev === 'error') && !d.cur && c.evs.filter((x) => x.ev === 'state').pop().state === 'idle', JSON.stringify(c.evs.slice(-3)));
        d.opts.streamsRetryMs = 100;
        // the same film straight after: an empty answer was not kept
        streamMode = 'none';
        c.send({ cmd: 'play', id: movie.id, rect: '1280x720', quality: '720' });
        await c.waitFor((x) => x.ev === 'error', 10000);
        streamMode = '';
        c.clear();
        c.send({ cmd: 'play', id: movie.id, rect: '1280x720', quality: '720' });
        await c.waitFor((x) => x.ev === 'state' && x.state === 'playing', 30000);
        c.send({ cmd: 'stop' });
        await c.waitFor((x) => x.ev === 'state' && x.state === 'idle', 10000);
        c.send({ cmd: 'diag' });
        assert.ok((await c.waitFor((x) => x.ev === 'diag', 10000)).lines.some((l) => /^Addons: Test catalog, Test streams \(streams\)$/.test(l)));
    });
    await t('ctl.sock: iDrive 8 locks it to kn_kino8 once the app came back through it, opens it again when it does not; iDrive 7 as ever', async () => {
        const mk = (o) => {
            const x = Object.create(d.constructor.prototype);
            const root = fs.mkdtempSync(path.join(tmp, 'lock')), logs2 = [];
            const apps = path.join(root, 'oap_12201', 'data', 'apps');
            fs.mkdirSync(apps, { recursive: true });
            fs.mkdirSync(path.join(root, 'state'));
            Object.assign(x, { opts: Object.assign({}, d.opts, { oapRoot: root, mgrUid: process.getuid(), stateDir: path.join(root, 'state'), sock: path.join(root, 's'), lockTryMs: 100 }, o), log: (m) => logs2.push(m), logs2: logs2, server: { listening: true }, client: null, cur: null, apps: apps, fetchUid: null, webUid: null, ranges: { ranges: [{ min: 20000, max: 29999 }], own: [] } });
            fs.writeFileSync(x.opts.sock, '');
            fs.writeFileSync(path.join(apps, 'kn_kino.json'), JSON.stringify({ userId: 20001 }));
            fs.writeFileSync(path.join(apps, 'kn_kino8.json'), JSON.stringify({ userId: 20008 }));
            return x;
        };
        const chown = fs.chownSync;
        fs.chownSync = () => undefined;
        try {
            const client = (x) => ({ destroy: () => { x.client = null; } });
            const x = mk();
            x.lockSocket();
            if (!CAR8) { assert.strictEqual(x.sockUid, 20001); return; }
            assert.ok(x.sockShared(), 'no app yet: not tried');
            x.client = client(x); x.cur = 'film';
            x.lockSocket();
            assert.ok(x.sockShared(), 'not while something plays');
            x.cur = null;
            x.lockSocket();
            assert.deepStrictEqual([x.sockUid, x.client], [20008, null], 'locked, the app dropped');
            x.client = client(x);
            x.lockSocket();
            assert.ok(x.client && x.sockUid === 20008);
            assert.strictEqual(JSON.parse(fs.readFileSync(path.join(x.opts.stateDir, 'app-uid8.json'), 'utf8')).uid, 20008);
            assert.ok(/^Phone page: can start/.test(x.phoneDiag()));
            // the next start: locked at once; the app gone from the registry: root only
            const y = mk({ stateDir: x.opts.stateDir });
            y.lockSocket();
            assert.strictEqual(y.sockUid, 20008);
            fs.unlinkSync(path.join(y.apps, 'kn_kino8.json'));
            y.lockSocket();
            assert.strictEqual(y.sockUid, 0);
            // a uid that is not the app's: it does not come back, so the socket opens again and is not tried twice
            const z = mk();
            z.lockSocket();
            z.client = client(z);
            z.lockSocket();
            assert.strictEqual(z.sockUid, 20008);
            await sleep(150);
            z.lockSocket();
            assert.ok(z.sockShared() && (fs.statSync(z.opts.sock).mode & 0o777) === 0o660);
            z.client = client(z);
            z.lockSocket();
            assert.ok(z.sockShared() && z.client);
            assert.ok(/cannot start.*uid 20008 was not the app/.test(z.phoneDiag()));
        } finally { fs.chownSync = chown; }
    });
    await t('the clock wrong: kinofetch.py request answers as the usual helper does', async () => {
        const run = (q) => new Promise((resolve) => { const p = cp.spawn(PY, ['-I', path.join(__dirname, '..', 'kinofetch.py'), 'request', '--no-cert-time', '--cache-dir', tmp, '--lease', path.join(tmp, 'none')]); let o = ''; p.stdout.on('data', (b) => { o += b; }); p.on('close', () => resolve(JSON.parse(o))); p.stdin.end(JSON.stringify(q)); });
        const base = 'http://127.0.0.1:' + port;
        const r = await run({ method: 'GET', url: base + '/a/manifest.json', headers: { Accept: 'application/json' }, body: null, timeoutMs: 5000 });
        assert.strictEqual(r.status, 200);
        assert.strictEqual(JSON.parse(r.body).id, 'test.catalog');
        const h = await run({ method: 'GET', url: base + '/a/catalog/movie/top.json', headers: {}, body: null, timeoutMs: 5000 });
        assert.ok(h.status === 302 && /^\/cdn/.test(h.location), JSON.stringify(h));
        assert.ok(/https only/.test((await run({ method: 'GET', url: 'http://example.com/', timeoutMs: 1000 })).error));
    });
    await t('addons: listed, moved, removed (a catalog addon always stays)', async () => {
        c.send({ cmd: 'addons' });
        const a = await c.waitFor((x) => x.ev === 'addons');
        assert.deepStrictEqual(a.items.map((x) => x.name), ['Test catalog', 'Test streams']);
        c.clear();
        c.send({ cmd: 'addon_move', i: 1, by: -1 });
        assert.deepStrictEqual((await c.waitFor((x) => x.ev === 'addons')).items.map((x) => x.name), ['Test streams', 'Test catalog']);
        c.clear();
        c.send({ cmd: 'addon_add', url: 'http://evil.example/manifest.json' });
        assert.ok(/https/.test((await c.waitFor((x) => x.ev === 'error' && x.cmd === 'addon_add')).msg));
    });
    await t('pictures: one helper kept running answers many at once; a picture it cannot get fails alone', async () => {
        const starts = path.join(tmp, 'thumb-starts');
        fs.writeFileSync(starts, '');
        const keep = { cmd: d.opts.thumbCmd };
        d.opts.thumbCmd = [process.execPath, path.join(__dirname, 'fake_thumb_serve.js'), starts];
        try {
            const got = await Promise.all([1, 2, 3, 4, 5].map(() => d.thumbFetch(['ok'], 8)));
            assert.deepStrictEqual(got.map((b) => b.length), [8, 8, 8, 8, 8], 'five answers');
            assert.ok(new Set(got.map((b) => b[0])).size === 5, 'each its own (answers out of order matched by n)');
            await assert.rejects(d.thumbFetch(['nope'], 8), /no picture/);
            assert.strictEqual(fs.readFileSync(starts, 'utf8').length, 1, 'one helper start for all of them');
            // below the player in the processor's queue: nice 10 (field 19 of /proc/<pid>/stat), where renice runs
            if (fs.existsSync('/proc/' + d.thumbW.child.pid + '/stat')) {
                await sleep(300);
                const st = fs.readFileSync('/proc/' + d.thumbW.child.pid + '/stat', 'utf8'), f = st.slice(st.lastIndexOf(')') + 2).split(' ');
                assert.strictEqual(Number(f[16]), 10, 'the helper at nice 10: ' + f[16]);
            }
            d.thumbW.stop();
            await sleep(200);
            d.opts.thumbServe = false;
            assert.strictEqual((await d.thumbFetch(['ok'], 8)).length, 8, 'one per picture, as before, when switched off');
            assert.strictEqual(fs.readFileSync(starts, 'utf8').length, 2);
        } finally { d.opts.thumbCmd = keep.cmd; d.opts.thumbServe = undefined; }
    });
    await t('pictures while a film plays: one at a time and no warm-up; three at once otherwise', async () => {
        const was = { state: d.state, paused: d.paused };
        try {
            d.state = 'playing'; d.paused = false;
            assert.deepStrictEqual([d.thumbLane(), d.thumbLane(), d.thumbLane()], [0, 0, 0], 'one lane while playing');
            assert.ok(d.filmPlaying());
            d.paused = true;
            assert.ok(!d.filmPlaying(), 'paused: not held');
            const l = [d.thumbLane(), d.thumbLane(), d.thumbLane()];
            assert.strictEqual(new Set(l).size, 3, 'three lanes when not playing: ' + l);
        } finally { d.state = was.state; d.paused = was.paused; }
    });
    await t('diag (Settings > Diagnostics): what plays, the player clock, the sound, the hand-over, the last log lines - no tokens', async () => {
        c.clear();
        c.send({ cmd: 'play', id: movie.id, rect: '1280x720', quality: '720' });
        await c.waitFor((x) => x.ev === 'state' && x.state === 'playing', 30000);
        await c.waitFor((x) => x.ev === 'time' && x.elapsed > 1500, 15000);
        c.send({ cmd: 'diag' });
        const m = await c.waitFor((x) => x.ev === 'diag', 10000);
        const all = m.lines.join('\n');
        assert.strictEqual(m.version, JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'component.json'), 'utf8')).version);
        assert.ok(/^Kino movie service \d+\.\d+\.\d+ \(built [\d-]+\) \| Node v/.test(m.lines[0]), m.lines[0]);
        assert.ok(/# Now\nState: playing \| .+ \| at \d+:\d\d of \d+:\d\d/.test(all), all);
        assert.ok(/Player clock: last tick \d+ s ago \| picture decoder: running/.test(all), all);
        assert.ok(/# Sound\nConnection to the car: id /.test(all), all);
        assert.ok(/# Hand-over \(YouTube service\)\nYouTube service: not running/.test(all), all);
        assert.ok(/# Log \(the last lines, UTC\)\n\d\d:\d\d:\d\d /.test(all), all);
        assert.ok(all.indexOf(movie.id) < 0, 'the id of what plays is not on the page (redacted as in a report)');
        c.send({ cmd: 'stop' });
        await c.waitFor((x) => x.ev === 'state' && x.state === 'idle', 10000);
    });
    await t('hand-over (docs/YOUTUBE.md): the YouTube service is told to stop before the car gets a file; told by it, the film stops and lets go; its connection is no leftover', async () => {
        const { Handover } = require('../handover.js');
        let holds = true;
        const yields = [];
        const tube = new Handover({ self: 'kn-tube-d', mine: path.join(tmp, 'tube-peer.sock'), theirs: path.join(tmp, 'peer.sock'), log: () => {},
            onYield: async (from) => { yields.push({ from: from, files: P.files.length }); holds = false; return 'playing'; }, holds: () => holds });
        assert.strictEqual(await tube.listen(), true);
        c.clear();
        P.files.length = 0;
        c.send({ cmd: 'play', id: movie.id, rect: '1280x720', quality: '720' });
        await c.waitFor((x) => x.ev === 'state' && x.state === 'playing', 30000);
        assert.ok(yields.length >= 1, 'asked to yield');
        assert.deepStrictEqual([yields[0].from, yields[0].files], ['kn-kino-d', 0], 'before the first file went to the car');
        assert.ok(logs.some((l) => /^hand-over: kn-tube-d was playing: stopped, the sound let go/.test(l)), 'said');
        assert.strictEqual(await tube.peerHolds(), true, 'the film holds the sound');
        // asked once per play: a seek far ahead (the file again from there) and the roll to audio.m4a do not ask again
        // (0.1.13 asked in startAudio: the wait raced the roll on the car, the picture stuck on a frame)
        const asked = yields.length;
        c.send({ cmd: 'seek', ms: 60000 });
        await c.waitFor((x) => x.ev === 'time' && x.elapsed >= 60000, 20000);
        assert.strictEqual(yields.length, asked, 'not asked again on a seek');
        // the YouTube service plays: the film stops (idle), the sound let go
        const r = await tube.yieldPeer();
        assert.ok(r && (r.was === 'playing' || r.was === 'paused'), JSON.stringify(r));
        await c.waitFor((x) => x.ev === 'state' && x.state === 'idle', 10000);
        assert.ok(d.audio.connId === null || d.audio.connId === undefined, 'no connection kept');
        if (!CAR8) assert.ok(!conns.some((x) => x.sourceID === 1046), 'the car has no connection of ours: ' + JSON.stringify(conns));
        assert.strictEqual(await tube.peerHolds(), false);
        assert.ok(logs.some((l) => /^hand-over: kn-tube-d plays: stopped \(was (playing|paused)\)/.test(l)));
        // a connection of the YouTube service is not a leftover: no sweep while it holds the sound
        if (!CAR8) {
            holds = true;
            conns.push({ mainConnectionID: 900, sourceID: 1046 });
            assert.strictEqual(await d.audio.dropLeftovers(), 0);
            assert.ok(conns.some((x) => x.mainConnectionID === 900), 'kept');
            holds = false;
            assert.strictEqual(await d.audio.dropLeftovers(), 1);
            assert.ok(!conns.some((x) => x.mainConnectionID === 900), 'an earlier run\'s: dropped');
        }
        tube.close();
        // and without the other service, plays as ever
        P.files.length = 0;
        c.clear();
        c.send({ cmd: 'play', id: movie.id, rect: '1280x720', quality: '720' });
        await c.waitFor((x) => x.ev === 'state' && x.state === 'playing', 30000);
        c.send({ cmd: 'stop' });
        await c.waitFor((x) => x.ev === 'state' && x.state === 'idle', 10000);
    });
    if (CAR8) await t('Live sound test: not on iDrive 8', async () => {
        assert.ok(c.evs.concat([]).length >= 0 && !d.liveTest);
        c.clear();
        c.send({ cmd: 'live_test' });
        await c.waitFor((x) => x.ev === 'error' && x.cmd === 'live_test');
        assert.ok(!d.liveTest);
    });
    else await t('Live sound test: 6 kinds of file, the best AAC and WAV filled while they play; a refused file is passed over; a play ends it', async () => {
        const run = async (bytes) => {
            // the car's media engine as another process with the file open: it reads `bytes` in front of the clock
            const proc = path.join(tmp, 'proc7'), pd = path.join(proc, '4242');
            cp.execFileSync('rm', ['-rf', proc]);
            ['fd', 'fdinfo'].forEach((x) => fs.mkdirSync(path.join(pd, x), { recursive: true }));
            fs.writeFileSync(path.join(pd, 'comm'), 'mediaengine\n');
            d.opts.procDir = proc;
            const eng = setInterval(() => {
                const I = d.liveTest && d.liveTest.cur;
                if (!I || I.file !== P.file) return;
                try { fs.unlinkSync(path.join(pd, 'fd', '7')); } catch (e) { /* none */ }
                fs.symlinkSync(I.file, path.join(pd, 'fd', '7'));
                fs.writeFileSync(path.join(pd, 'fdinfo', '7'), 'pos:\t' + Math.floor(I.info.head + P.pos * I.info.bps / 1000 + bytes) + '\nflags:\t0100000\n');
            }, 5);
            P.files.length = 0;
            c.clear();
            c.send({ cmd: 'live_test' });
            const r = await c.waitFor((x) => x.ev === 'diag' && x.lines.some((l) => /^Result: /.test(l)), 90000);
            clearInterval(eng);
            return r.lines.slice(0, 14).filter((x) => !/^\d\d:\d\d:/.test(x));   // (the page's log says them again)
        };
        // as the car did: 7.1 MB ahead
        let l = await run(7100000), all = l.slice(0, 14).join('\n');
        if (process.env.KINO_LOG) console.log(all);
        assert.ok(l.some((x) => /^Result: OK - AAC, 32 kB frames and WAV 96 kHz 24 bit/.test(x)), all);
        assert.ok(l.some((x) => /^1\. AAC, 4 kB frames: reads 3\d\.\d s ahead \(7\.\d MB\)$/.test(x)), all);
        assert.ok(l.some((x) => /^4\. AAC, 32 kB frames: reads [45]\.\d s ahead/.test(x)), all);
        assert.strictEqual(l.filter((x) => /^Live, .* GOOD$/.test(x)).length, 2, all);
        assert.deepStrictEqual(P.files.map((f) => f.name), ['livep1.m4a', 'livep2.m4a', 'livep3.m4a', 'livep4.m4a', 'livep5.wav', 'livep6.wav', 'livef4.m4a', 'livef6.wav']);
        assert.ok(!conns.length, 'the sound let go');
        assert.ok(!fs.existsSync(path.join(cache, 'kinolivetst')), 'its files gone');
        // a player that refuses the biggest frames and WAV, and reads much further ahead
        P.refuse = /livep(4|5|6)/;
        l = await run(60000000); all = l.slice(0, 14).join('\n');
        P.refuse = null;
        assert.ok(l.some((x) => /^Result: NO FILE GOOD ENOUGH/.test(x)), all);
        assert.strictEqual(l.filter((x) => /^[456]\. .*NO: the player said/.test(x)).length, 3, all);
        assert.ok(!conns.length);
        // a play takes over; a second press stops
        c.clear();
        c.send({ cmd: 'live_test' });
        await c.waitFor((x) => x.ev === 'diag' && x.lines.some((s) => /^Running: /.test(s)), 20000);
        c.send({ cmd: 'play', id: movie.id, rect: '1280x720', quality: '720' });
        await c.waitFor((x) => x.ev === 'diag' && x.lines.some((s) => /NOT FINISHED - a title was played/.test(s)), 10000);
        await c.waitFor((x) => x.ev === 'state' && x.state === 'playing', 30000);
        c.send({ cmd: 'live_test' });
        await c.waitFor((x) => x.ev === 'diag' && d.liveTest && d.liveTest.cur && d.liveTest.cur.ticks && x.lines.some((s) => /^Running: /.test(s)), 20000);
        assert.ok(!d.cur, 'the film stopped');
        c.clear();
        c.send({ cmd: 'live_test' });
        await c.waitFor((x) => x.ev === 'diag' && x.lines.some((s) => /NOT FINISHED - stopped by hand/.test(s)), 10000);
        assert.ok(!conns.length);
    });
    await t('Skip intro: episodes play from their start to the end while the sound is compared (0.1.23: stopped, idle); the second one\'s intro is said, a skip past it plays on', async () => {
        streamMode = 'intro';
        const ks = d.kinoInit().keys, eps = ['tt0000002:1:1', 'tt0000002:1:2'].map((v) => Object.keys(ks).find((k) => ks[k].t === 'ep' && ks[k].sid === v));
        assert.ok(eps[0] && eps[1]);
        const over = (x) => x.ev === 'state' && ['idle', 'ended', 'error'].indexOf(x.state) >= 0;
        const from = logs.length;
        try {
            for (let i = 0; i < 2; i++) {
                c.clear();
                c.send({ cmd: 'play', id: eps[i], rect: '1280x720', quality: '720' });
                await c.waitFor((x) => x.ev === 'state' && x.state === 'playing', 30000);
                if (i === 1) {
                    const it = await c.waitFor((x) => x.ev === 'intro' || over(x), 30000);
                    assert.strictEqual(it.ev, 'intro', JSON.stringify(it));
                    assert.ok(it.id === eps[1] && Math.abs(it.from - 45) <= 3 && Math.abs(it.to - 85) <= 3, JSON.stringify(it));
                    c.send({ cmd: 'seek', ms: Math.max(d.elapsed + 1000, it.to * 1000) });
                }
                const st = await c.waitFor(over, 60000);
                assert.strictEqual(st.state, 'ended', JSON.stringify(st));
                await sleep(300);
            }
        } finally { streamMode = ''; c.send({ cmd: 'stop' }); await sleep(300); }
        const l = logs.slice(from);
        assert.ok(!l.some((x) => /fault|TypeError|ReferenceError/.test(x)), l.filter((x) => /fault|Error/.test(x)).join('\n'));
    });
    await t('unit: ranking, BAD_RE, subtitles parser, offers', async () => {
        const s = (name, title, extra) => Object.assign({ name: name, title: title, url: 'https://x/y' }, extra || {});
        assert.strictEqual(kino.score(s('A', 'Movie.2160p.HEVC'), 720, 0), null);
        assert.strictEqual(kino.score(s('A', 'Movie.1080p.10bit.x264'), 720, 0), null);
        assert.strictEqual(kino.score({ name: 'T', infoHash: 'ab' }, 720, 0), null);
        assert.ok(kino.score(s('A', 'Movie.720p.x264'), 720, 0) > kino.score(s('A', 'Movie.1080p.x264'), 720, 0), '720 at 720');
        assert.ok(kino.score(s('A', 'Movie.1080p.x264'), 1080, 0) > kino.score(s('A', 'Movie.720p.x264'), 1080, 0), '1080 at 1080');
        assert.ok(kino.score(s('A', 'Movie.720p.x264 💾 1.2 GB'), 720, 0) > kino.score(s('A', 'Movie.720p.x264 💾 9 GB'), 720, 0), 'smaller');
        assert.ok(kino.score(s('A', 'Movie.720p.CAM'), 720, 0) < kino.score(s('A', 'Movie.480p.x264'), 720, 0), 'no cams');
        assert.deepStrictEqual(kino.langsOf('Movie 1080p \u{1F1EC}\u{1F1E7} \u{1F1EB}\u{1F1F7} MULTi'), ['en', 'fr', 'multi']);
        assert.deepStrictEqual(kino.langsOf('Movie.2020.1080p.DUTCH.x264'), ['nl']);
        assert.deepStrictEqual(kino.langsOf('It is a movie in it'), [], 'lower-case words are not tags');
        assert.ok(kino.score(s('A', 'Movie.720p.GERMAN.x264'), 720, 0, 'de') > kino.score(s('A', 'Movie.720p.x264'), 720, 0, 'de'), 'the language asked first');
        assert.ok(kino.score(s('A', 'Movie.720p.GERMAN.x264'), 720, 0, 'orig') < kino.score(s('A', 'Movie.720p.x264'), 720, 0, 'orig'), 'original: a dub after');
        assert.deepStrictEqual(kino.parseSubs('1\n00:00:01,500 --> 00:00:03,000\n<i>Hello</i>\nthere\n\n2\n00:01:00.000 --> 00:01:02.250\nBye\n'),
            [[1500, 3000, 'Hello\nthere'], [60000, 62250, 'Bye']]);
        assert.ok(kino.offers({ resources: ['stream'], types: ['movie'], idPrefixes: ['tt'] }, 'stream', 'movie', 'tt1'));
        assert.ok(!kino.offers({ resources: ['stream'], types: ['movie'], idPrefixes: ['tt'] }, 'stream', 'series', 'tt1'));
        assert.ok(!kino.offers({ resources: [{ name: 'stream', types: ['movie'], idPrefixes: ['kitsu'] }], types: ['movie'] }, 'stream', 'movie', 'tt1'));
    });
    await t('thumb.js --url: a poster sits on a dark band, a wide picture fills the tile', async () => {
        const { thumbRgba } = require('../thumb.js');
        const enc = (w, h) => cp.execFileSync(FF, ['-v', 'error', '-f', 'lavfi', '-i', 'color=c=red:s=' + w + 'x' + h, '-frames:v', '1', '-f', 'mjpeg', '-']);
        const tall = thumbRgba(enc(200, 300), 320, 180, true);
        assert.strictEqual(tall[0], 20, 'the band at the left edge');
        assert.ok(tall[(90 * 320 + 160) * 4] > 200, 'red in the middle');
        const wide = thumbRgba(enc(640, 360), 320, 180, true);
        assert.ok(wide[0] > 200, 'filled');
        const poster = thumbRgba(enc(640, 360), 200, 300, 'cover');
        assert.strictEqual(poster.length, 240000, '--poster: 200x300');
        assert.ok(poster[0] > 200 && poster[(150 * 200 + 100) * 4] > 200, 'a wide picture cropped to fill the poster');
    });

    console.log(results.join('\n'));
    c.destroy();
    await d.close();
    server.close();
    const failed = results.filter((r) => r.indexOf('FAIL') === 0).length;
    if (failed && !process.env.KINO_LOG) console.log('\nlast log lines:\n' + logs.slice(-40).join('\n'));
    console.log(failed ? failed + ' failed' : 'all passed');
    process.exit(failed ? 1 : 0);
}
main().catch((e) => { console.error(e); process.exit(1); });
