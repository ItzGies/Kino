'use strict';
// SPDX-License-Identifier: GPL-3.0-or-later
// The Kino app's own tests: the built package (dist/kn_kino) on the stubbed head unit, against kino_stage.js's demo
// service. Pages, the rail, the featured title, a series opening on its episodes, Settings, and Next episode during
// the credits (also with the controls hidden, and pressed).   python3 kit/tools/build.py kn_kino && node kit/tools/test_kino_ui.js
const assert = require('assert');
const { stage } = require('./kino_stage');

const results = [];
async function t(name, fn) {
    try { await fn(); results.push('ok   ' + name); } catch (e) { results.push('FAIL ' + name + '\n     ' + (e.stack || e).split('\n').slice(0, 3).join('\n     ')); }
}

async function main() {
    process.env.KINO_STAGE_SETS = JSON.stringify({ recent: ['cabin'], continue_card: false });   // (Continue on start: test_kino_extras.js)   // (YouTube search's test runs it)
    const s = await stage();
    const { d, send, frame, tap, keys, id, MOVIES, SHOWS, sleep, tube, tsend } = s;
    const last = (cmd) => d.got.filter((m) => m.cmd === cmd).slice(-1)[0];
    await frame(800); await frame(800);
    // out of the player (its Back) to the pages
    const back = async () => { for (let i = 0; i < 3 && keys().indexOf('ov:back') >= 0; i++) { tap('ov:back'); await frame(400); } };

    await t('hello and the first page: the Kino caps asked, no YouTube account asked for', async () => {
        assert.ok(last('hello'), 'hello sent');
        assert.ok(!d.got.some((m) => m.cmd === 'auth'), 'no sign-in started');
        assert.ok(d.got.some((m) => m.cmd === 'audio_lang' && m.lang === 'orig' && !m.now), 'the Sound language told on connect');
    });
    await t('the top bar: Movies, Series, Library, Addons, then Settings, Search and the YouTube switch; first for the knob', async () => {
        const rail = keys().filter((k) => /^rail:/.test(k));
        assert.deepStrictEqual(rail, ['rail:home', 'rail:subs', 'rail:wl', 'rail:addons', 'rail:settings', 'rail:search', 'rail:mode'], 'no My series page: it is part of Library');
        assert.deepStrictEqual(keys().slice(0, rail.length), rail, 'before the page\'s targets');
    });
    await t('Movies: the featured title first (its Play), then the shelves; its press plays it', async () => {
        tap('rail:home'); await frame(600); await frame(600);
        const ks = keys().filter((k) => /^h:/.test(k));
        assert.strictEqual(ks[0], 'h:0:' + id('m' + MOVIES[0][0]), 'the hero: the first movie of the first shelf');
        assert.ok(ks.filter((k) => /^h:\d+:/.test(k)).length >= 12, 'the hero and two shelves of six: ' + ks.length);
        assert.ok(d.got.some((m) => m.cmd === 'feed' && m.which === 'subs'), 'Series asked along with Movies');
        s.disp.focusPage(ks.find((k) => /^h:2:/.test(k))); await frame(400); await frame(400);   // (scrolled to the first poster shelf)
        assert.ok(d.got.some((m) => m.cmd === 'thumb' && m.kind === 'poster'), 'the shelves ask for posters');
        assert.ok(d.got.some((m) => m.cmd === 'thumb' && !m.kind && m.id === id('m' + MOVIES[0][0])), 'the featured title asks for its wide picture (the backdrop)');
        d.got.length = 0;
        tap(ks[0]); await frame(300);
        assert.strictEqual((last('play') || {}).id, id('m' + MOVIES[0][0]), 'played');
        send({ ev: 'state', state: 'idle', id: null }); await frame(300);
        await back();
    });
    await t('Series: a series opens on its episodes (playlist), its tiles marked Series', async () => {
        await back(); tap('rail:subs'); await frame(600); await frame(600);
        const first = keys().find((k) => /^s:0:/.test(k));
        assert.strictEqual(first, 's:0:' + id('s' + SHOWS[0][0]));
        assert.ok(!keys().some((k) => /UC[\w-]{22}|::find/.test(k)), 'no YouTube channels row');
        d.got.length = 0;
        tap(first); await frame(600); await frame(600);
        assert.strictEqual((last('playlist') || {}).id, id('s' + SHOWS[0][0]), 'its episodes asked');
        const eps = keys().filter((k) => /^l:\d+:/.test(k) && !/^l:0:/.test(k) && !/season/.test(k));   // (Up next and the season tabs: test_kino_extras.js)
        assert.strictEqual(eps.length, 8, 'season 1\'s eight episodes drawn: ' + eps.length);
    });
    await t('Library: Continue watching, My series (posters that open the episodes), Watched (not what is in progress)', async () => {
        await back(); tap('rail:wl'); await frame(600); await frame(600);
        assert.ok(d.got.some((m) => m.cmd === 'playlists') && d.got.some((m) => m.cmd === 'feed' && m.which === 'hist'), 'its three lists asked');
        const ks = keys().filter((k) => /^w:\d+:/.test(k));
        assert.deepStrictEqual(ks.filter((k) => /^w:1:/.test(k)), ['w:1:' + id('m' + MOVIES[2][0])], 'in progress (row 0: Short on time?)');
        assert.deepStrictEqual(ks.filter((k) => /^w:2:/.test(k)), SHOWS.slice(0, 2).map((x) => 'w:2:' + id('s' + x[0])), 'my series');
        assert.deepStrictEqual(ks.filter((k) => /^w:3:/.test(k)), [MOVIES[4], MOVIES[0]].map((x) => 'w:3:' + id('m' + x[0])), 'watched, without the one in progress');
        d.got.length = 0;
        tap('w:2:' + id('s' + SHOWS[0][0])); await frame(400);
        assert.strictEqual((d.got.find((m) => m.cmd === 'playlist') || {}).id, id('s' + SHOWS[0][0]), 'a series opens on its episodes');
        await back(); tap('rail:home'); await frame(600); await frame(600);
        const rows = new Set(keys().filter((k) => /^h:\d+:/.test(k)).map((k) => k.split(':')[1]));
        assert.strictEqual(rows.size, 4, 'Movies: featured, Continue watching, two shelves; no Library shelf: ' + [...rows]);
    });
    await t('Search: Type a search and the recent searches, no Menu tile', async () => {
        tap('rail:search'); await frame(600);
        assert.ok(keys().indexOf('r:0:::type') >= 0, keys().slice(0, 12).join(' '));
        assert.ok(!keys().some((k) => /::menu/.test(k)), 'no Menu tile');
    });
    const pressAction = async (label) => {
        const card = s.disp.sheet, acts = card.spec.actions();
        const i = acts.findIndex((a) => a.label === label);
        assert.ok(i >= 0, label + ' among ' + acts.map((a) => a.label).join(', '));
        card.focus = i;
        const r = card.press();
        if (r === 'close') s.disp.closeSheet();
        await frame(400);
    };
    await t('Settings on the rail: a Kino card (both services, the account, data this month) with Diagnostics and Settings', async () => {
        tap('rail:settings'); await frame(400);
        const card = s.disp.sheet;
        assert.ok(card && card.spec && card.spec.heading === 'Kino', 'the Kino card');
        const rows = card.spec.rows();
        assert.deepStrictEqual(rows.map((r) => r[0]), ['Movies & Series', 'YouTube', 'YouTube account', 'Data this month', 'Version']);
        assert.strictEqual(rows[1][1], 'v0.1.4', 'the YouTube service running, its version');
        assert.deepStrictEqual(card.spec.actions().map((a) => a.label), ['Sign out of YouTube', 'Stremio', 'Diagnostics', 'Settings']);
        s.disp.closeSheet(); await frame(300);
    });
    await t('Diagnostics: the app\'s line, then each service\'s own lines (asked on opening and on Refresh)', async () => {
        tap('rail:settings'); await frame(400);
        d.got.length = 0; tube.got.length = 0;
        await pressAction('Diagnostics');
        await frame(400); await frame(400);
        assert.ok(d.got.some((m) => m.cmd === 'diag') && tube.got.some((m) => m.cmd === 'diag'), 'both asked');
        const sh = s.disp.sheet;
        assert.strictEqual(sh.title, 'Diagnostics');
        const all = sh.spec.lines().join('\n');
        assert.ok(/^Kino app \d/.test(all), all.slice(0, 200));
        assert.ok(/# MOVIES & SERIES · kn-kino-d\nConnection: yes \| player: idle\nKino movie service 0\.1\.15/.test(all), all);
        assert.ok(/# YOUTUBE · kn-tube-d\nConnection: yes \| player: idle\nKino YouTube service \(RideTube\) 0\.1\.4/.test(all), all);
        d.got.length = 0;
        const live = sh.spec.actions()[0], refresh = sh.spec.actions()[1];
        assert.strictEqual(live.label, 'Live sound test');
        live.run(); await frame(400);
        assert.ok(d.got.some((m) => m.cmd === 'live_test'), 'the test asked of the movie service');
        assert.strictEqual(refresh.label, 'Refresh');
        refresh.run(); await frame(400);
        assert.ok(d.got.some((m) => m.cmd === 'diag'), 'asked again');
        s.disp.closeSheet(); await frame(300);
    });
    await t('Settings on the rail: the settings sheet over the page, without the player\'s Repeat and Zoom', async () => {
        tap('rail:settings'); await frame(400);
        await pressAction('Settings');
        const sh = s.disp.sheet;
        assert.ok(sh && sh.settings, 'the settings sheet is open');
        const rows = sh.rows().map((r) => r.label).join(' | ');
        assert.ok(/Stream quality/.test(rows) && /Video while driving/.test(rows), 'quality and video-while-driving listed: ' + rows);
        assert.ok(!/Repeat|Fill the screen/.test(rows), 'no Repeat or Zoom rows');
        s.disp.closeSheet(); await frame(300);
    });
    await t('Addons: the list from the service and Add an addon', async () => {
        tap('rail:addons'); await frame(600); await frame(600);
        assert.ok(d.got.some((m) => m.cmd === 'addons'), 'asked');
        assert.ok(keys().indexOf('a:0:::addon2') >= 0 && keys().indexOf('a:0:::addon-add') >= 0, keys().filter((k) => /^a:/.test(k)).join(' '));
    });
    // the player near an episode's end
    const ep2 = id('e2ep'), ep3 = id('e3ep');
    await t('the player: no On phone button; Next episode only in the credits', async () => {
        tap('rail:wl'); await frame(300);
        send({ ev: 'playlist', id: 'x', title: '', items: [] });
        if (s.hu.handlers && s.hu.handlers.BTN_LIST) s.hu.handlers.BTN_LIST();
        send({ ev: 'state', state: 'playing', pct: null, id: ep2, title: 'Family Matters Again S1 E2', buffering: false });
        send({ ev: 'time', elapsed: 300000, total: 1320000 });
        await frame(600); await frame(600);
        assert.ok(keys().indexOf('ov:play') >= 0, 'the player: ' + keys().join(' '));
        assert.ok(keys().indexOf('ov:qr') < 0, 'no On phone');
        assert.ok(keys().indexOf('ov:next') < 0, 'no Next episode at 5 min of 22');
        // no chapters: the last 4 % (45 to 90 s), not 2.5 min before the end of a sitcom
        send({ ev: 'time', elapsed: 1170000, total: 1320000 }); await frame(600); await frame(600);
        assert.ok(keys().indexOf('ov:next') < 0, 'no Next episode 2.5 min before the end');
        send({ ev: 'time', elapsed: 1290000, total: 1320000 }); await frame(600); await frame(600);
        assert.ok(keys().indexOf('ov:next') >= 0, 'Next episode in the last 30 s: ' + keys().join(' '));
    });
    await t('Quality: a list of what the streams offer; a pick asks for it and closes the list', async () => {
        send({ ev: 'qualities', id: ep2, list: ['1080', '720'], cur: '720' });
        tap('ov:bar'); await frame(200); tap('ov:bar'); await frame(300);   // (controls shown, playing on)
        tap('ov:q'); await frame(400);
        assert.deepStrictEqual(keys().filter((k) => /^ov:qm:/.test(k)), ['ov:qm:auto', 'ov:qm:1080', 'ov:qm:720']);
        assert.ok(keys().indexOf('ov:ff') < 0, '+10 s not under the list');
        d.got.length = 0;
        tap('ov:qm:1080'); await frame(400);
        assert.deepStrictEqual(d.got.filter((m) => m.cmd === 'quality').map((m) => m.quality), ['1080']);
        assert.ok(!keys().some((k) => /^ov:qm:/.test(k)), 'closed');
        send({ ev: 'qualities', id: 'other', list: ['480'], cur: '480' });
        tap('ov:q'); await frame(400);
        assert.deepStrictEqual(keys().filter((k) => /^ov:qm:/.test(k)), ['ov:qm:auto', 'ov:qm:1080', 'ov:qm:720', 'ov:qm:480', 'ov:qm:360'], 'another title\'s list is not this one\'s: all of them');
        tap('ov:q'); await frame(300);
    });
    await t('Audio: the languages the streams and the file offer; a pick asks for the title again in it', async () => {
        send({ ev: 'langs', id: ep2, list: ['en', 'fr'], cur: 'en', tracks: ['en'] });
        tap('ov:a'); await frame(400);
        assert.deepStrictEqual(keys().filter((k) => /^ov:am:/.test(k)), ['ov:am:orig', 'ov:am:en', 'ov:am:fr']);
        assert.ok(keys().indexOf('ov:play') < 0 && keys().indexOf('ov:q') >= 0, 'Play out from under the list, Quality still there');
        d.got.length = 0;
        tap('ov:am:fr'); await frame(400);
        assert.deepStrictEqual(d.got.filter((m) => m.cmd === 'audio_lang').map((m) => [m.lang, m.now]), [['fr', true]]);
        assert.ok(!keys().some((k) => /^ov:am:/.test(k)), 'closed');
        tap('ov:a'); await frame(300);
        assert.ok(keys().indexOf('ov:am:fr') >= 0, 'French ticked stays listed');
        tap('ov:am:orig'); await frame(300);
    });
    await t('Next episode: a movie never offers it', async () => {
        send({ ev: 'state', state: 'playing', pct: null, id: id('m' + MOVIES[1][0]), title: MOVIES[1][0], buffering: false });
        send({ ev: 'time', elapsed: 6300000, total: 6420000 }); await frame(600); await frame(600);
        assert.ok(keys().indexOf('ov:next') < 0, 'no Next episode for a film');
        // a film that ends: nothing else starts by itself (no Up next)
        d.got.length = 0;
        send({ ev: 'state', state: 'ended', pct: null, id: id('m' + MOVIES[1][0]), title: MOVIES[1][0], buffering: false });
        await frame(600); await sleep(5600); await frame(600);
        assert.strictEqual(d.got.filter((m) => m.cmd === 'play').length, 0, 'nothing played after a film: ' + JSON.stringify(d.got.filter((m) => m.cmd === 'play')));
        send({ ev: 'state', state: 'playing', pct: null, id: ep2, title: 'Family Matters Again S1 E2', buffering: false });
        send({ ev: 'time', elapsed: 1290000, total: 1320000 }); await frame(600); await frame(600);
    });
    await t('Next episode stays while the controls hide, and a press plays the next one', async () => {
        await sleep(4600); await frame(400);
        assert.ok(keys().indexOf('ov:next') >= 0, 'still there with the controls hidden: ' + keys().join(' '));
        d.got.length = 0;
        tap('ov:next'); await frame(300);
        assert.strictEqual((last('play') || {}).id, ep3, 'S1 E3 played: ' + JSON.stringify(d.got.filter((m) => m.cmd === 'play')));
    });

    // ---- YouTube mode (docs/YOUTUBE.md): the same pages on the YouTube service (kn-tube-d)
    const f2 = async () => { await frame(500); await frame(500); };
    await t('YouTube: the switch shows its Home from the YouTube service (featured, 16:9 shelves); the movie service is left alone', async () => {
        await back();
        send({ ev: 'state', state: 'idle', pct: null });
        await f2();
        tap('rail:mode'); await f2(); await f2();
        assert.strictEqual(s.hu.settings.get('mode'), 'youtube');
        assert.ok(tube.got.some((m) => m.cmd === 'feed' && m.which === 'home'), 'its Home asked');
        const ks = keys().filter((k) => /^h:/.test(k));
        assert.ok(/^h:0:y0Building/.test(ks[0]), 'the featured video first: ' + ks.slice(0, 3));
        assert.ok(keys().indexOf('rail:addons') < 0, 'no Addons in YouTube mode');
        assert.ok(!tube.got.some((m) => m.cmd === 'audio_lang'), 'no Sound language for YouTube');
        assert.strictEqual(s.hu.settings.get('mode'), 'youtube', 'kept');
    });
    await t('YouTube search: the creators found as a row of channels, then the results; more as the page scrolls', async () => {
        tube.got.length = 0;
        tap('rail:search'); await f2();
        tap('r:0:::recent0'); await f2(); await f2();
        assert.deepStrictEqual(tube.got.filter((m) => m.cmd === 'search').map((m) => m.q), ['cabin'], 'asked the YouTube service');
        assert.ok(!d.got.slice(-20).some((m) => m.cmd === 'search' && m.q === 'cabin'), 'not the movie service');
        const ks = keys();
        assert.ok(ks.some((k) => /^r:1:UCoffgridways/.test(k)) && ks.some((k) => /^r:1:UCtrackdays/.test(k)), 'the creators: ' + ks.filter((k) => /^r:/.test(k)).slice(0, 8));
        assert.ok(ks.some((k) => /^r:2:y1/.test(k)), 'the results after them');
        s.disp.scrollPage(4000); await f2(); await f2();
        assert.ok(tube.got.some((m) => m.cmd === 'search_more' && m.q === 'cabin'), 'the next page asked near the end');
        await sleep(300); await f2();
        assert.ok(keys().filter((k) => /^r:\d+:y/.test(k)).length >= 12 || tube.got.filter((m) => m.cmd === 'search_more').length >= 1, 'more results');
    });
    await t('YouTube channel: its shelves, then every video, more as it scrolls', async () => {
        tube.got.length = 0;
        tap('rail:search'); await f2();
        s.disp.scrollPage(-8000); await f2();
        tap(keys().find((k) => /^r:1:UCoffgridways/.test(k))); await f2(); await f2();
        assert.ok(tube.got.some((m) => m.cmd === 'channel') && tube.got.some((m) => m.cmd === 'uploads' && !m.more), 'the channel and its uploads asked');
        await sleep(300); await f2();   // (its videos come)
        s.disp.focusPage(keys().filter((k) => /^c:/.test(k)).slice(-1)[0]); await f2(); await f2();   // (the knob down to the last video)
        assert.ok(tube.got.some((m) => m.cmd === 'uploads' && m.more), 'the next uploads asked near the end: ' + tube.got.map((g) => g.cmd + (g.more ? '+' : '')).filter((x) => x !== 'thumb').join(' '));
    });
    await t('YouTube: a video plays on the YouTube service; Now playing in Movies & Series switches back to it', async () => {
        tube.got.length = 0; d.got.length = 0;
        tap('rail:home'); await f2();
        tap(keys().find((k) => /^h:1:y/.test(k))); await f2(); await f2();
        assert.ok(tube.got.some((m) => m.cmd === 'play'), 'played there');
        assert.ok(!d.got.some((m) => m.cmd === 'play'), 'not on the movie service');
        assert.ok(keys().indexOf('ov:a') >= 0, 'Sound only in YouTube, where Audio is for movies (test_kino_extras.js)');
        await back(); await f2();
        tap('rail:mode'); await f2(); await f2();
        assert.strictEqual(s.hu.settings.get('mode'), 'kino');
        assert.ok(keys().indexOf('rail:player') >= 0, 'Now playing shown (the YouTube video)');
        tap('rail:player'); await f2();
        assert.strictEqual(s.hu.settings.get('mode'), 'youtube', 'back in YouTube mode, on its player');
        tsend({ ev: 'state', state: 'idle' }); await f2();
        await back(); tap('rail:mode'); await f2();
    });

    console.log(results.join('\n'));
    const failed = results.filter((r) => r.indexOf('FAIL') === 0).length;
    console.log(failed ? failed + ' failed' : 'all passed');
    process.exit(failed ? 1 : 0);
}
main().catch((e) => { console.error(e); process.exit(1); });
