'use strict';
// SPDX-License-Identifier: GPL-3.0-or-later
// Kino screens as PNG files, drawn in software from the frames the app sends the renderer: a fake service (demo
// catalogs, pictures made with ffmpeg), the stubbed head unit, then Movies, Series, an episode list, the player during
// the credits (Next episode) and the Addons page.   python3 kit/tools/build.py kn_kino && node kit/tools/preview_kino.js <out dir>
// (The video layer is not drawn in software: the player's picture is a still put behind the overlay.)
const fs = require('fs');
const os = require('os');
const path = require('path');
const net = require('net');
const cp = require('child_process');

const OUT = path.resolve(process.argv[2] || 'preview');
const ROOT = path.join(__dirname, '..', '..');
const stage = path.join(ROOT, 'dist', 'kn_kino');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
// one raw frame from ffmpeg (some lavfi sources end with status 255 after the frame: the bytes are what counts)
const raw = (args, n) => { let b; try { b = cp.execFileSync('ffmpeg', args, { maxBuffer: 64 << 20 }); } catch (e) { b = e.stdout || Buffer.alloc(0); } if (b.length < n) throw new Error('ffmpeg gave ' + b.length + ' bytes'); return b.slice(0, n); };
fs.mkdirSync(OUT, { recursive: true });

// demo pictures: 320x180 RGBA from ffmpeg's test sources, each its own colours
function picture(i) {
    const srcs = ['mandelbrot=size=320x180:start_scale=' + (2 + i * 0.3), 'gradients=size=320x180:seed=' + (i + 3), 'cellauto=size=320x180:rule=' + (18 + i * 7), 'life=size=320x180:seed=' + i + ':mold=10:life_color=#ff8844:death_color=#112244'];
    return raw(['-v', 'error', '-f', 'lavfi', '-i', srcs[i % srcs.length], '-frames:v', '1', '-vf', 'format=rgba', '-f', 'rawvideo', '-'], 320 * 180 * 4).toString('base64');
}
const MOVIES = [['The Long Night', '2024', 'Drama, Thriller', '7.8', 7260], ['Harbour Lights', '2023', 'Romance', '6.9', 6420], ['Iron Coast', '2025', 'Action', '7.2', 8100],
    ['Small Hours', '2022', 'Comedy', '6.4', 5580], ['Glass Orchard', '2024', 'Mystery', '7.5', 6900], ['Northbound', '2021', 'Adventure', '7.0', 7800]];
const SHOWS = [['Family Matters Again', '2009-2020', 'Comedy', '8.5'], ['The Station', '2019-', 'Crime, Drama', '8.1'], ['Orbit', '2022-', 'Sci-Fi', '7.7'], ['Kitchen Wars', '2018-', 'Reality', '6.8']];
const id = (s) => (s.replace(/[^A-Za-z0-9]/g, '') + 'xxxxxxxxxxx').slice(0, 11);
const movie = (m) => ({ id: id('m' + m[0]), title: m[0], channel: m[1] + ' \u00b7 ' + m[2], duration_s: m[4], meta: ['\u2605 ' + m[3]] });
const show = (m) => ({ id: id('s' + m[0]), title: m[0], channel: m[1] + ' \u00b7 ' + m[2], duration_s: null, meta: ['\u2605 ' + m[3], 'Series'], pl: true });

async function main() {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'kino-prev-'));
    const sock = path.join(dir, 'ctl.sock');
    const d = { got: [], conn: null };
    const pics = {};
    let n = 0;
    await new Promise((r) => net.createServer((c) => {
        d.conn = c;
        let buf = '';
        c.setEncoding('utf8');
        c.on('data', (x) => {
            buf += x;
            let i;
            while ((i = buf.indexOf('\n')) >= 0) {
                const m = JSON.parse(buf.slice(0, i)); buf = buf.slice(i + 1); d.got.push(m);
                if (m.cmd === 'thumb') { if (!pics[m.id]) pics[m.id] = picture(n++); send({ ev: 'thumb', id: m.id, w: 320, h: 180, rgba: pics[m.id] }); }
                if (m.cmd === 'auth_status') send({ ev: 'auth', state: 'signed_in' });
                if (m.cmd === 'hello') send({ ev: 'hello', service: '0.1.4', caps: ['kino', 'related', 'remote', 'subs', 'subs_toggle', 'loop'] });
                if (m.cmd === 'feed' && m.which === 'home') send({ ev: 'feed', which: 'home', items: MOVIES.map(movie), shelves: [{ title: 'Popular movies', items: MOVIES.map(movie) }, { title: 'Featured movies', items: MOVIES.slice().reverse().map(movie) }] });
                if (m.cmd === 'feed' && m.which === 'subs') send({ ev: 'feed', which: 'subs', items: SHOWS.map(show), shelves: [{ title: 'Popular series', items: SHOWS.map(show) }, { title: 'Featured series', items: SHOWS.slice().reverse().map(show) }] });
                if (m.cmd === 'feed' && (m.which === 'wl' || m.which === 'hist')) send({ ev: 'feed', which: m.which, items: [], shelves: [] });
                if (m.cmd === 'positions') send({ ev: 'positions', items: [{ id: id('m' + MOVIES[2][0]), ms: 2400000, total: 8100000, done: false, at: Date.now(), title: MOVIES[2][0], duration_s: 8100 }] });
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
    const hu = headUnit(stage, { dataDir: dir, fresh: true, image: () => Promise.resolve(), log: quiet });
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
    await hu.ui.open('VIEW');
    // as on the car with mgu-render routing touch: the kit runs the whole screen (no HMI bar)
    if (disp.gpu) { disp.gpu.touch = true; disp._place(); }
    const frame = async (ms) => { for (let k = 0; k < 4; k++) { await hu.loopFn(); await sleep((ms || 300) / 4); } };
    const shot = (name, still, full) => {
        const cv = hu.lastCv, pl = disp.place || {};
        const w = full && pl.scale ? Math.round(pl.w / pl.scale) : cv.w || 1600, h = full && pl.scale ? Math.round(pl.h / pl.scale) : cv.h || 520;
        const c = new Canvas(w, h);
        if (still) c.drawImage(still.data, still.w, still.h, 0, 0, w, h);
        rec.play(cv.words(), c);
        fs.writeFileSync(path.join(OUT, name + '.png'), c.png());
        console.log(path.join(OUT, name + '.png'), w + 'x' + h);
    };
    const tap = (key) => { const t = (disp.pageTargets || []).find((x) => x.key === key); if (!t) throw new Error('no target ' + key + ': ' + (disp.pageTargets || []).map((x) => x.key).slice(0, 30).join(' ')); t.run(); };
    await frame(800); await frame(800);
    tap('rail:home'); await frame(600); await frame(600);
    shot('1-movies');
    disp.focusPage((disp.pageTargets || []).find((x) => /^h:\d+:/.test(x.key) && x.key !== (disp.pageTargets.find((y) => /^h:0:/.test(y.key)) || {}).key).key);
    await frame(600); shot('2-movies-focus');
    tap('rail:subs'); await frame(600); await frame(600);
    shot('3-series');
    tap((disp.pageTargets || []).find((x) => /^s:0:/.test(x.key)).key); await frame(600); await frame(600);
    shot('4-episodes');
    tap('rail:addons'); await frame(600); await frame(600);
    shot('5-addons');
    // the player near an episode's end: the credits, Next episode
    tap('rail:pl'); await frame(300);
    const ep = { id: id('e2ep'), title: 'S1 E2 \u00b7 The Bicycle', channel: SHOWS[0][0], duration_s: 1320, meta: [] };
    send({ ev: 'playlist', id: 'x', title: '', items: [] });
    hu.handlers && hu.handlers.BTN_LIST && hu.handlers.BTN_LIST();
    send({ ev: 'state', state: 'playing', pct: null, id: ep.id, title: 'Family Matters Again S1 E2', buffering: false });
    send({ ev: 'time', elapsed: 1250000, total: 1320000 });
    await frame(600); await frame(600);
    const stillB = raw(['-v', 'error', '-f', 'lavfi', '-i', 'gradients=size=1600x520:seed=9', '-frames:v', '1', '-vf', 'format=rgba', '-f', 'rawvideo', '-'], 1600 * 520 * 4);
    const still = { data: stillB, w: 1600, h: 520 };
    shot('6-player-credits', still, true);
    tap('ov:close' === 'x' ? 'ov:close' : 'ov:bar'); await frame(100);   // (a press on the bar toggles: once more to play on)
    tap('ov:bar'); await frame(100);
    send({ ev: 'time', elapsed: 1262000, total: 1320000 });
    await sleep(4500); await frame(600);
    shot('7-player-credits-hidden', still, true);
    speed = 60; await sleep(1200); await frame(600);
    shot('8-driving-credits', null, true);
    process.exit(0);
}
main().catch((e) => { console.error(e); process.exit(1); });
