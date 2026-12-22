'use strict';
// SPDX-License-Identifier: GPL-3.0-or-later
// Kino screens as PNG files (Movies, Series, an episode list, Addons, the player during the credits), drawn in
// software from the frames the app sends the renderer, on kino_stage.js's demo service.
//   python3 kit/tools/build.py kn_kino && node kit/tools/preview_kino.js <out dir>
// (The video layer is not drawn in software: the player's picture is a still put behind the overlay.)
const fs = require('fs');
const path = require('path');
const cp = require('child_process');
const { stage } = require('./kino_stage');
const OUT = path.resolve(process.argv[2] || 'preview');
fs.mkdirSync(OUT, { recursive: true });

async function main() {
    const { hu, disp, send, frame, tap, shot: shot0, id, SHOWS, sleep, speed } = await stage();
    const shot = (name, still, full) => shot0(path.join(OUT, name + '.png'), still, full);
    const raw = (args, n) => { let b; try { b = cp.execFileSync('ffmpeg', args, { maxBuffer: 64 << 20 }); } catch (e) { b = e.stdout || Buffer.alloc(0); } return b.slice(0, n); };
    await frame(800); await frame(800);
    tap('rail:home'); await frame(600); await frame(600);
    shot('1-movies', null, true);
    disp.focusPage((disp.pageTargets || []).filter((x) => /^h:2:/.test(x.key))[1].key);   // a poster in Popular movies
    await frame(600); await frame(600); shot('2-movies-focus', null, true);
    tap('rail:subs'); await frame(600); await frame(600);
    shot('3-series', null, true);
    disp.focusPage((disp.pageTargets || []).filter((x) => /^s:1:/.test(x.key))[0].key);
    await frame(600); await frame(600); shot('3b-series-shelves', null, true);
    tap((disp.pageTargets || []).find((x) => /^s:0:/.test(x.key)).key); await frame(600); await frame(600);
    shot('4-episodes', null, true);
    tap('rail:wl'); await frame(600); await frame(600); await frame(600);
    shot('4b-library', null, true);
    tap('rail:addons'); await frame(600); await frame(600);
    shot('5-addons', null, true);
    tap('rail:settings'); await frame(600);
    shot('5b-settings', null, true);
    disp.closeSheet(); await frame(300);
    // the player near an episode's end: the credits, Next episode
    tap('rail:wl'); await frame(300);
    const ep = { id: id('e2ep'), title: 'S1 E2 \u00b7 The Bicycle', channel: SHOWS[0][0], duration_s: 1320, meta: [] };
    send({ ev: 'playlist', id: 'x', title: '', items: [] });
    hu.handlers && hu.handlers.BTN_LIST && hu.handlers.BTN_LIST();
    send({ ev: 'state', state: 'playing', pct: null, id: ep.id, title: 'Family Matters Again S1 E2', buffering: false });
    send({ ev: 'time', elapsed: 1250000, total: 1320000 });
    await frame(600); await frame(600);
    const stillB = raw(['-v', 'error', '-f', 'lavfi', '-i', 'gradients=size=1600x520:seed=9', '-frames:v', '1', '-vf', 'format=rgba', '-f', 'rawvideo', '-'], 1600 * 520 * 4);
    const still = { data: stillB, w: 1600, h: 520 };
    shot('6-player-credits', still, true);
    send({ ev: 'qualities', id: ep.id, list: ['1080', '720', '480'], cur: '720' });
    tap('ov:q'); await frame(300); await frame(300);
    shot('6b-player-quality', still, true);
    tap('ov:q'); await frame(300);
    send({ ev: 'langs', id: ep.id, list: ['en', 'fr', 'nl'], cur: 'en', tracks: ['en', 'fr'] });
    tap('ov:a'); await frame(300); await frame(300);
    shot('6c-player-audio', still, true);
    tap('ov:a'); await frame(300);
    tap('ov:close' === 'x' ? 'ov:close' : 'ov:bar'); await frame(100);   // (a press on the bar toggles: once more to play on)
    tap('ov:bar'); await frame(100);
    send({ ev: 'time', elapsed: 1262000, total: 1320000 });
    await sleep(4500); await frame(600);
    shot('7-player-credits-hidden', still, true);
    // waiting for the stream: the spinner over the picture, then round the pause button with the controls up
    send({ ev: 'state', state: 'playing', pct: null, id: ep.id, title: 'Family Matters Again S1 E2', buffering: true });
    await sleep(4500); await frame(300); await frame(300);   // (the controls hide again)
    shot('7b-player-buffering', still, true);
    tap('ov:bar'); await frame(300); await frame(300);
    shot('7c-player-buffering-controls', still, true);
    send({ ev: 'state', state: 'playing', pct: null, id: ep.id, title: 'Family Matters Again S1 E2', buffering: false });
    await frame(300);
    speed(60); await sleep(1200); await frame(600);
    shot('8-driving-credits', null, true);
    process.exit(0);
}
main().catch((e) => { console.error(e); process.exit(1); });
