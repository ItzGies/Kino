'use strict';
// SPDX-License-Identifier: GPL-3.0-or-later
// The built Kino app (dist/kn_kino) on a stubbed head unit, against a fake service with demo catalogs, its frames
// drawable in software: used by preview_kino.js (PNG files) and test_kino_ui.js (the app's own tests).
// stage() -> { hu, disp, d (the commands the app sent: d.got), send(ev), frame(), tap(key), keys(), shot(file?), speed(kmh), ids }
const fs = require('fs');
const os = require('os');
const path = require('path');
const net = require('net');
const cp = require('child_process');

const ROOT = path.join(__dirname, '..', '..');
// KINO_HMI=ID8: the iDrive 8 build (python3 kit/tools/build.py --hmi ID8 kn_kino -> dist/kn_kino8) on a renderer as
// an iDrive 8 has it: 2880 x 960, touch routed, IterioDev's dialect (as BeeMTube2's test_ridetube8.js stages it)
const ID8 = process.env.KINO_HMI === 'ID8';
const APP = path.join(ROOT, 'dist', ID8 ? 'kn_kino8' : 'kn_kino');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
// one raw frame from ffmpeg (some lavfi sources end with status 255 after the frame: the bytes are what counts)
const raw = (args, n) => { let b; try { b = cp.execFileSync('ffmpeg', args, { maxBuffer: 64 << 20 }); } catch (e) { b = e.stdout || Buffer.alloc(0); } if (b.length < n) throw new Error('ffmpeg gave ' + b.length + ' bytes'); return b.slice(0, n); };

// demo pictures: 320x180 RGBA from ffmpeg's test sources, each its own colours
function picture(i) {
    const srcs = ['mandelbrot=size=320x180:start_scale=' + (2 + i * 0.3), 'gradients=size=320x180:seed=' + (i + 3), 'cellauto=size=320x180:rule=' + (18 + i * 7), 'life=size=320x180:seed=' + i + ':mold=10:life_color=#ff8844:death_color=#112244'];
    return raw(['-v', 'error', '-f', 'lavfi', '-i', srcs[i % srcs.length], '-frames:v', '1', '-vf', 'format=rgba', '-f', 'rawvideo', '-'], 320 * 180 * 4).toString('base64');
}
// demo posters: 200x300, a colour wash with a pattern, each its own
function poster(i) {
    const srcs = ['gradients=size=200x300:seed=' + (i * 5 + 1) + ':c0=0x1d2b53:c1=0xff6a3d', 'mandelbrot=size=200x300:start_scale=' + (1.4 + i * 0.25), 'gradients=size=200x300:seed=' + (i + 9) + ':c0=0x0b3d3a:c1=0x43d3c0', 'cellauto=size=200x300:rule=' + (30 + i * 5)];
    return raw(['-v', 'error', '-f', 'lavfi', '-i', srcs[i % srcs.length], '-frames:v', '1', '-vf', 'format=rgba', '-f', 'rawvideo', '-'], 200 * 300 * 4).toString('base64');
}
const MOVIES = [['The Long Night', '2024', 'Drama, Thriller', '7.8', 7260], ['Harbour Lights', '2023', 'Romance', '6.9', 6420], ['Iron Coast', '2025', 'Action', '7.2', 8100],
    ['Small Hours', '2022', 'Comedy', '6.4', 5580], ['Glass Orchard', '2024', 'Mystery', '7.5', 6900], ['Northbound', '2021', 'Adventure', '7.0', 7800]];
const SHOWS = [['Family Matters Again', '2009-2020', 'Comedy', '8.5'], ['The Station', '2019-', 'Crime, Drama', '8.1'], ['Orbit', '2022-', 'Sci-Fi', '7.7'], ['Kitchen Wars', '2018-', 'Reality', '6.8']];
const id = (s) => (s.replace(/[^A-Za-z0-9]/g, '') + 'xxxxxxxxxxx').slice(0, 11);
const movie = (m) => ({ id: id('m' + m[0]), title: m[0], channel: m[1] + ' \u00b7 ' + m[2], duration_s: m[4], meta: ['\u2605 ' + m[3]], poster: true });
const show = (m) => ({ id: id('s' + m[0]), title: m[0], channel: m[1] + ' \u00b7 ' + m[2], duration_s: null, meta: ['\u2605 ' + m[3], 'Series'], pl: true, poster: true });

async function stage() {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'kino-prev-'));
    const sock = path.join(dir, 'ctl.sock');
    const d = { got: [], conn: null };
    const pics = {}, posters = {};
    let n = 0, np = 0;
    await new Promise((r) => net.createServer((c) => {
        d.conn = c;
        let buf = '';
        c.setEncoding('utf8');
        c.on('data', (x) => {
            buf += x;
            let i;
            while ((i = buf.indexOf('\n')) >= 0) {
                const m = JSON.parse(buf.slice(0, i)); buf = buf.slice(i + 1); d.got.push(m);
                if (m.cmd === 'thumb' && m.kind === 'poster') { if (!posters[m.id]) posters[m.id] = poster(np++); send({ ev: 'thumb', id: m.id, kind: 'poster', w: 200, h: 300, rgba: posters[m.id] }); continue; }
                if (m.cmd === 'thumb') { if (!pics[m.id]) pics[m.id] = picture(n++); send({ ev: 'thumb', id: m.id, w: 320, h: 180, rgba: pics[m.id] }); }
                if (m.cmd === 'auth_status') send({ ev: 'auth', state: 'signed_in' });
                if (m.cmd === 'hello') send({ ev: 'hello', service: '0.1.4', caps: ['kino', 'related', 'remote', 'subs', 'subs_toggle', 'loop'] });
                // (KINO_STAGE_FEED_MS: the catalogs answer this late - the pages on their way, for the previews)
                if (m.cmd === 'feed' && process.env.KINO_STAGE_FEED_MS && !m.late) { const late = Object.assign({}, m, { late: true }); setTimeout(() => c.emit('data', JSON.stringify(late) + '\n'), Number(process.env.KINO_STAGE_FEED_MS)); continue; }
                if (m.cmd === 'feed' && m.which === 'home') send({ ev: 'feed', which: 'home', items: MOVIES.map(movie), shelves: [{ title: 'Popular movies', items: MOVIES.map(movie) }, { title: 'Featured movies', items: MOVIES.slice().reverse().map(movie) }] });
                if (m.cmd === 'feed' && m.which === 'subs') send({ ev: 'feed', which: 'subs', items: SHOWS.map(show), shelves: [{ title: 'Popular series', items: SHOWS.map(show) }, { title: 'Featured series', items: SHOWS.slice().reverse().map(show) }] });
                if (m.cmd === 'feed' && (m.which === 'wl' || m.which === 'hist')) send({ ev: 'feed', which: m.which, items: (m.which === 'wl' ? [MOVIES[2]] : [MOVIES[2], MOVIES[4], MOVIES[0]]).map(movie), shelves: [] });
                if (m.cmd === 'playlists') send({ ev: 'playlists', items: SHOWS.slice(0, 2).map((x) => ({ id: id('s' + x[0]), title: x[0], count: null, meta: ['Last: S1 E2'], thumb: id('s' + x[0]), poster: true })) });
                if (m.cmd === 'positions') send({ ev: 'positions', items: [{ id: id('m' + MOVIES[2][0]), ms: 2400000, total: 8100000, done: false, at: Date.now(), title: MOVIES[2][0], duration_s: 8100 },
                    { id: id('e1ep'), ms: 1320000, total: 1320000, done: true, at: Date.now() - 86400000, title: 'S1 E1 \u00b7 Pilot', duration_s: 1320 }] });
                if (m.cmd === 'playlist') send({ ev: 'playlist', id: m.id, title: SHOWS[0][0], items: [1, 2, 3, 4, 5, 6, 7, 8].map((e) => ({ id: id('e' + e + 'ep'), title: 'S1 E' + e + ' \u00b7 ' + ['Pilot', 'The Bicycle', 'Come Fly', 'The Incident', 'Coal Digger', 'Run for Your Wife', 'En Garde', 'Great Expectations'][e - 1], channel: SHOWS[0][0], duration_s: 1320, meta: ['2009-10-0' + e] })) });
                if (m.cmd === 'related') send({ ev: 'related', id: m.id, items: [{ id: id('e3ep'), title: 'S1 E3 \u00b7 Come Fly', channel: SHOWS[0][0], duration_s: 1320, meta: [] }] });
                if (m.cmd === 'addons') send({ ev: 'addons', items: [{ name: 'Cinemeta', ok: true, resources: ['catalog', 'meta'] }, { name: 'OpenSubtitles v3', ok: true, resources: ['subtitles'] }, { name: 'My streams', ok: true, resources: ['stream'] }] });
            }
        });
        c.on('error', () => {});
    }).listen(sock, r));
    function send(o) { if (d.conn) d.conn.write(JSON.stringify(o) + '\n'); }
    process.env.MGU_YT_SOCKET = sock;
    process.env.MGU_RENDERD_FILE = path.join(dir, 'stream.bin');
    process.env.MGU_YT_VIDEO = path.join(dir, 'mgu-video-kino');
    const { headUnit } = require('./hu-stub');
    const quiet = { info: () => {}, warn: () => {}, error: (e) => console.error(e), debug: () => {} };
    const hu = headUnit(APP, { dataDir: dir, fresh: true, image: () => Promise.resolve(), log: quiet });
    const rec = require(path.join(hu.kitDir, 'record'));
    // the software path has no op for pictures: drawn as images (nearest pixel) for the preview
    rec.Recorder.prototype.picture = function (pid, x, y, w, h) { return this.image(pid, x, y, w, h); };
    // the player's overlay is drawn in its own px under a scale (xf): the software path skips scaled parts, so the
    // preview keeps it unscaled (the overlay's px are the page's here)
    rec.Recorder.prototype.xf = function () { return this; };
    const { Canvas } = require(path.join(hu.kitDir, 'canvas'));
    const disp = hu.display;
    { const pres = disp.present.bind(disp); disp.present = (nm, cv, si) => { hu.lastCv = cv; return pres(nm, cv, si); }; }
    let speedH = null, speed = 0;   // the car's speed, said every 0.5 s (an old reading counts as moving); null: silent
    setInterval(() => { if (speedH && speed !== null) speedH({ speedVehicleCentreOfGravity: speed }); }, 500).unref();
    hu.ctx.signals = {
        watch: async (i, nm, h) => { if (h && h.statusCarSpeed2) speedH = h.statusCarSpeed2; return {}; },
        proxy: async (i) => ({ i }), set: async () => {}, call: async () => Promise.reject(new Error('no')), on: async () => {},
    };
    hu.ctx.scroll = (dy) => disp.scrollPage(dy);
    hu.ctx.hideButton = (b, hide) => disp.hideButton(b, hide);
    hu.ctx.onPageFocus = (fn) => { disp.onPageFocus = fn; };
    hu.ctx.focus = (k) => disp.focusPage(k);
    hu.ctx.hmiLanguage = () => 'en_GB';
    hu.start();
    if (ID8 && disp.gpu) { disp.gpu.screen = { w: 2880, h: 960 }; disp.gpu.iterio = true; }
    await hu.ui.open('VIEW');
    // as on the car with mgu-render routing touch: the kit runs the whole screen (no HMI bar)
    if (disp.gpu) { disp.gpu.touch = true; disp._place(); }
    const frame = async (ms) => { for (let k = 0; k < 4; k++) { await hu.loopFn(); await sleep((ms || 300) / 4); } };
    const shot = (name, still, full) => {
        const cv = hu.lastCv, pl = disp.place || {};
        const w = full && pl.scale ? Math.round(pl.w / pl.scale) : cv.w || 1600, h = full && pl.scale ? Math.round(pl.h / pl.scale) : cv.h || 520;
        const c = new Canvas(w, h);
        if (still) c.drawImage(still.data, still.w, still.h, 0, 0, w, h);
        // the kit's sheet (Settings) is drawn over the page by the display: its own recording
        rec.play(disp.sheet && disp.sheetRec ? disp.sheetRec.words() : cv.words(), c);
        if (name) { fs.writeFileSync(name, c.png()); console.log(name, w + 'x' + h); }
        return c;
    };
    const tap = (key) => { const t = (disp.pageTargets || []).find((x) => x.key === key); if (!t) throw new Error('no target ' + key + ': ' + (disp.pageTargets || []).map((x) => x.key).slice(0, 30).join(' ')); t.run(); };
    // the whole screen as the car shows it (iDrive 8: the HMI's strip above, its climate bar below): kit/tools/surface.js
    const screenShot = (name) => {
        const { surfaceCanvas } = require('./surface');
        const words = disp.sheet && disp.sheetRec ? disp.sheetRec.words() : hu.lastCv.words();   // (a sheet's recording is drawn whole)
        const c = surfaceCanvas(words, disp.place, disp.gpu.screen, hu.kitDir);
        if (name) { fs.writeFileSync(name, c.png()); console.log(name, c.w + 'x' + c.h); }
        return c;
    };
    return { hu, disp, d, send, frame, tap, shot, screenShot, ID8, keys: () => (disp.pageTargets || []).map((x) => x.key), speed: (v) => { speed = v; }, id, MOVIES, SHOWS, sleep };
}
module.exports = { stage };
