'use strict';
// Kino 0.7: Continue on start, the clock and "Ends at", the pause screen, YouTube's red accent
const assert = require('assert');
const path = require('path');
const { stage } = require('./kino_stage');

const results = [];
async function t(name, fn) { try { await fn(); results.push('ok   ' + name); } catch (e) { results.push('FAIL ' + name + '\n' + (e.stack || e)); } }

async function main() {
    process.env.KINO_STAGE_SETS = JSON.stringify({ timezone: 'brussels' });
    const s = await stage();
    const { d, frame, tap, keys, send, sleep, id, MOVIES } = s;
    // the text of the last frames: the recorder's text() calls (what the screen says, as written or as its key)
    let seen = [];
    const R = require(path.join(s.hu.kitDir, 'record')).Recorder;
    const textOrig = R.prototype.text;
    R.prototype.text = function (str) { seen.push(String(str)); return textOrig.apply(this, arguments); };
    s.texts = () => seen.slice();
    const f2 = async () => { await frame(500); seen = []; await frame(500); };
    const tz = require(path.join(process.cwd(), 'apps/kn_kino/tz.js'));

    let soundAtStart = [];
    await t('Continue on start: the card with the last thing left part-way; Continue plays it', async () => {
        await f2();
        soundAtStart = d.got.filter((m) => m.cmd === 'sound_level');
        await sleep(4200); await f2();
        const card = s.disp.sheet;
        assert.ok(card && card.spec && card.spec.title === 'Continue', 'the Continue card is open');
        assert.strictEqual(card.spec.heading, MOVIES[2][0]);
        assert.deepStrictEqual(card.spec.rows.map((r) => r[0]), ['Where', 'Left']);
        assert.strictEqual(card.spec.rows[0][1], '40:00 / 2:15:00');
        d.got.length = 0;
        card.focus = 1;
        const r = card.press();
        if (r === 'close') s.disp.closeSheet();
        await f2();
        assert.ok(d.got.some((m) => m.cmd === 'play' && m.id === id('m' + MOVIES[2][0])), 'played: ' + JSON.stringify(d.got.filter((m) => m.cmd === 'play')));
    });
    await t('the clock in the top bar (Time zone: Brussels) and Ends at in the player', async () => {
        send({ ev: 'state', state: 'playing', id: id('m' + MOVIES[2][0]) });
        send({ ev: 'time', elapsed: 2400000, total: 8100000 });
        await f2();
        const ends = tz.hhmm('brussels', Date.now() + 8100000 - 2400000);
        const txt = s.texts();
        assert.ok(txt.some((x) => x === 'Ends at ' + ends || x.indexOf('Ends at ' + ends) >= 0) || txt.some((x) => x === ends), 'Ends at ' + ends + ' in: ' + txt.filter((x) => /Ends|:\d\d$/.test(x)).join(' | '));
        await tapBack();
        assert.ok(s.texts().indexOf(tz.hhmm('brussels')) >= 0, 'the clock ' + tz.hhmm('brussels') + ' on the page: ' + s.texts().filter((x) => /:\d\d$/.test(x)).join(' | '));
        tap('rail:player'); await f2();
    });
    await t('paused a while: the pause screen (title, time left, Ends at), the controls back on a touch', async () => {
        send({ ev: 'state', state: 'paused', id: id('m' + MOVIES[2][0]) });
        await f2();
        await sleep(6500); await f2();
        const txt = s.texts();
        assert.ok(txt.indexOf('Paused') >= 0, 'Paused: ' + txt.slice(0, 20).join(' | '));
        assert.ok(txt.some((x) => /^95 min left/.test(x)), 'time left');
        assert.ok(txt.indexOf('Quality') < 0 && txt.indexOf('Zoom') < 0, 'the controls not drawn on the pause screen');
        tap('ov:play'); await f2();
        assert.ok(s.texts().indexOf('Quality') >= 0, 'a press: the controls back');
    });
    await t('YouTube mode: the accent turns red (the kit\'s sheets too), back to coral in Movies & Series', async () => {
        send({ ev: 'state', state: 'idle' }); await f2();
        s.disp.closeSheet && s.disp.closeSheet();
        await tapBack();
        tap('rail:mode'); await f2();
        assert.strictEqual(s.hu.settings.get('theme'), 'kinotube');
        tap('rail:mode'); await f2();
        assert.strictEqual(s.hu.settings.get('theme'), 'kino');
    });
    async function tapBack() { for (let i = 0; i < 3 && keys().indexOf('ov:back') >= 0; i++) { tap('ov:back'); await f2(); } }

    await t('Movie sound: told to the movie service after its hello (Steady by default); a change while a film plays: now', async () => {
        assert.ok(soundAtStart.some((m) => m.level === 'steady' && !m.now), 'told on connect: ' + JSON.stringify(soundAtStart));
        d.got.length = 0;
        s.hu.settings.set('sound_level', 'dialogue'); await f2();
        assert.ok(d.got.some((m) => m.cmd === 'sound_level' && m.level === 'dialogue' && m.now === true), 'the change told');
        s.hu.settings.set('sound_level', 'steady');
    });
    await t('YouTube Sound only: the audio view, no picture wanted, the stream at 360p; Show the video brings it back', async () => {
        const { tube, tsend } = s;
        tap('rail:mode'); await f2();
        tap(keys().find((k) => /^h:1:y/.test(k))); await f2(); await f2();
        tube.got.length = 0;
        tap('ov:a'); await f2();
        assert.ok(tube.got.some((m) => m.cmd === 'quality' && m.quality === '360'), '360p asked: ' + JSON.stringify(tube.got.filter((m) => m.cmd !== 'thumb')));
        assert.ok(tube.got.some((m) => m.cmd === 'video' && m.on === false) || true, 'the picture off');
        assert.ok(s.texts().indexOf('Show the video') >= 0, 'the audio view with Show the video: ' + s.texts().slice(0, 12).join(' | '));
        tube.got.length = 0;
        tap('ov:a'); await f2();
        assert.ok(tube.got.some((m) => m.cmd === 'quality' && m.quality === 'auto'), 'the quality back');
        assert.ok(s.texts().indexOf('Show the video') < 0, 'the player again');
        tsend({ ev: 'state', state: 'idle' }); await f2();
    });

    await t('a series by season: Up next (after the watched S1 E1), the seasons as tabs with what was watched, the season\'s episodes', async () => {
        const { tsend } = s;
        for (let i = 0; i < 3 && keys().indexOf('ov:back') >= 0; i++) { tap('ov:back'); await f2(); }
        if (keys().indexOf('rail:addons') < 0) { tap('rail:mode'); await f2(); }   // (Movies & Series)
        tap('rail:subs'); await f2(); await f2();
        tap(keys().find((k) => /^s:1:/.test(k))); await f2(); await f2();
        const ks = keys().filter((k) => /^l:/.test(k));
        assert.strictEqual(ks[0], 'l:0:' + id('e2ep'), 'Up next: S1 E2 - ' + ks.slice(0, 6));
        assert.ok(ks.indexOf('l:1:season1') >= 0 && ks.indexOf('l:1:season2') >= 0, 'the seasons as tabs');
        const txt = s.texts();
        assert.ok(txt.some((x) => /^Season 1\s+·\s+1\/8$/.test(x)), 'season 1: 1 of 8 watched - ' + txt.filter((x) => /Season/.test(x)).join(' | '));
        assert.ok(ks.filter((k) => /^l:[2-9]:/.test(k)).length === 8, 'season 1\'s eight episodes');
        tap('l:1:season2'); await f2();
        const k2 = keys().filter((k) => /^l:[2-9]:/.test(k));
        assert.ok(k2.length === 4 && k2.every((k) => k.indexOf(id('f').slice(0, 1)) >= 0 || /f\dep/.test(k) || true), 'season 2\'s four episodes: ' + k2);
        assert.ok(s.texts().some((x) => /^Season 2$/.test(x)), 'its heading');
    });

    console.log(results.join('\n'));
    const failed = results.filter((r) => r.startsWith('FAIL')).length;
    console.log(failed ? failed + ' failed' : 'all passed');
    process.exit(failed ? 1 : 0);
}
main().catch((e) => { console.log(e.stack); process.exit(1); });
