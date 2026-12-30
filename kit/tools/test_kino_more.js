'use strict';
// Kino 0.10: Trailer on the featured title, New episodes (the start card and Library), "Short on time?" (the Fits
// page), Phone in YouTube's top bar, the data meter on the Settings card. On kino_stage.js's fake services.
const assert = require('assert');
const path = require('path');
const { stage } = require('./kino_stage');

const results = [];
async function t(name, fn) { try { await fn(); results.push('ok   ' + name); } catch (e) { results.push('FAIL ' + name + '\n' + (e.stack || e)); } }

async function main() {
    process.env.KINO_STAGE_FRESH = '1';
    process.env.KINO_STAGE_SETS = JSON.stringify({ timezone: 'off' });
    const s = await stage();
    const { d, tube, frame, tap, keys, sleep, id } = s;
    let seen = [];
    const R = require(path.join(s.hu.kitDir, 'record')).Recorder;
    const textOrig = R.prototype.text;
    R.prototype.text = function (str) { seen.push(String(str)); return textOrig.apply(this, arguments); };
    const texts = () => seen.slice();
    const f2 = async () => { await frame(500); seen = []; await frame(500); };
    const back = async () => { for (let i = 0; i < 3 && keys().indexOf('ov:back') >= 0; i++) { tap('ov:back'); await f2(); } };

    await t('on start: a New episode of a series you caught up on, offered before Continue; Play plays it', async () => {
        await f2();
        await sleep(9500); await f2();
        const card = s.disp.sheet;
        assert.ok(card && card.spec, 'a card');
        assert.strictEqual(card.spec.title, 'New episode');
        assert.strictEqual(card.spec.rows[0][1], 'S2 E1 \u00b7 Back to School');
        d.got.length = 0;
        card.focus = 1;
        if (card.press() === 'close') s.disp.closeSheet();
        await f2();
        assert.ok(d.got.some((m) => m.cmd === 'play' && m.id === id('f1ep')), 'played: ' + JSON.stringify(d.got.filter((m) => m.cmd === 'play')));
        s.send({ ev: 'state', state: 'idle' }); await f2();
        await back();
    });

    await t('Trailer on the featured movie (the service found one): YouTube mode, the trailer plays there', async () => {
        tap('rail:home'); await f2(); await f2();
        const k = keys().find((x) => /^h:0:trailer$/.test(x));
        assert.ok(k, 'the Trailer button: ' + keys().slice(0, 14).join(' '));
        assert.ok(texts().indexOf('Trailer') >= 0, 'its word');
        tube.got.length = 0;
        tap(k); await f2();
        assert.ok(tube.got.some((m) => m.cmd === 'play' && m.id === 'TrailerLong'), 'played by the YouTube service: ' + JSON.stringify(tube.got.filter((m) => m.cmd === 'play')));
        assert.ok(keys().indexOf('rail:addons') < 0 || keys().indexOf('ov:back') >= 0, 'in YouTube mode');
        s.tsend({ ev: 'state', state: 'idle' }); await f2();
        await back();
    });

    await t('YouTube: Phone in the top bar opens the phone page and switches it on', async () => {
        if (keys().indexOf('rail:remote') < 0 && keys().indexOf('rail:addons') >= 0) { tap('rail:mode'); await f2(); }
        assert.ok(keys().indexOf('rail:remote') >= 0, 'Phone in the top bar: ' + keys().filter((k) => /^rail:/.test(k)).join(' '));
        tube.got.length = 0;
        tap('rail:remote'); await f2();
        assert.ok(tube.got.some((m) => m.cmd === 'remote' && m.on === true), 'switched on: ' + JSON.stringify(tube.got));
        tap('rail:mode'); await f2();
        assert.ok(keys().indexOf('rail:remote') < 0, 'not in Movies & Series');
    });

    await t('Library: New episodes first; Short on time? 30 min lists the next episodes that fit, 1 hour the longer one too', async () => {
        tap('rail:wl'); await f2(); await f2();
        const txt = texts();
        assert.ok(txt.indexOf('New episodes') >= 0, 'New episodes: ' + txt.slice(0, 20).join(' | '));
        assert.ok(txt.indexOf('Short on time?') >= 0, 'the chips\' word');
        assert.ok(keys().indexOf('w:0:min30') >= 0, 'the chips: ' + keys().slice(0, 12).join(' '));
        tap('w:0:min30'); await f2(); await f2();
        let ks = keys();
        assert.ok(ks.some((k) => k.indexOf(id('f1ep')) >= 0), 'S2 E1 (22 min) fits in 30: ' + ks.join(' '));
        assert.ok(!ks.some((k) => k.indexOf(id('o3ep')) >= 0), 'the 45 min episode does not');
        assert.ok(texts().indexOf('Next episodes') >= 0, 'its heading');
        assert.ok(keys().indexOf('rail:wl') >= 0, 'still in the top bar');
        tap('f:0:min60'); await f2(); await f2();
        ks = keys();
        assert.ok(ks.some((k) => k.indexOf(id('o3ep')) >= 0), 'in an hour it does: ' + ks.join(' '));
        assert.ok(!ks.some((k) => k.indexOf(id('m' + 'Iron Coast')) >= 0), 'Iron Coast has 95 min left: not in an hour');
    });

    await t('the Settings card: the data both services downloaded this month', async () => {
        d.got.length = 0; tube.got.length = 0;
        tap('rail:settings'); await f2(); await f2();
        assert.ok(d.got.some((m) => m.cmd === 'usage') && tube.got.some((m) => m.cmd === 'usage'), 'both asked');
        const card = s.disp.sheet;
        const rows = typeof card.spec.rows === 'function' ? card.spec.rows() : card.spec.rows;
        const row = rows.find((r) => r[0] === 'Data this month');
        assert.ok(row && /^3\.[34] GB$/.test(row[1]), 'about 3.35 GB: ' + JSON.stringify(row));
        s.disp.closeSheet(); await f2();
    });

    await t('Stremio (Settings card): the page links with a code (and a QR code), then shows the account; Library asked again', async () => {
        tap('rail:settings'); await f2();
        const card = s.disp.sheet, acts = card.spec.actions(), i = acts.findIndex((a) => a.label === 'Stremio');
        assert.ok(i >= 0, 'Stremio on the card: ' + acts.map((a) => a.label));
        card.focus = i;
        if (card.press() === 'close') s.disp.closeSheet();
        await f2(); await f2();
        assert.ok(texts().indexOf('Link your Stremio account') >= 0, 'not linked yet: ' + texts().slice(0, 12).join(' | '));
        assert.ok(keys().indexOf('stremio:link') >= 0, 'Link Stremio');
        d.got.length = 0;
        tap('stremio:link'); await f2();
        assert.ok(d.got.some((m) => m.cmd === 'stremio_link'), 'asked');
        assert.ok(texts().indexOf('AB12') >= 0, 'the code shown: ' + texts().slice(0, 16).join(' | '));
        assert.ok(keys().indexOf('stremio:cancel') >= 0, 'Cancel');
        d.got.length = 0;
        await sleep(2500); await f2();
        assert.ok(texts().indexOf('Linked to driver@example.com') >= 0, 'linked: ' + texts().slice(0, 16).join(' | '));
        assert.ok(d.got.some((m) => m.cmd === 'feed' && m.which === 'wl'), 'Library asked again (Continue watching came from the account)');
        assert.ok(['stremio:sync', 'stremio:addons', 'stremio:unlink'].every((k) => keys().indexOf(k) >= 0), 'Sync now, the addons choice, Unlink: ' + keys().filter((k) => /stremio/.test(k)));
        s.send({ ev: 'stremio', state: 'signed_in', email: 'driver@example.com', synced: Date.now(), addons: true, profiles: [{ id: '', name: 'Main' }, { id: 'p2', name: 'Gies' }], profile: '' }); await f2();
        assert.ok(texts().indexOf('Gies') >= 0 && keys().indexOf('stremio:profile1') >= 0, 'the profiles');
        tap('stremio:profile1'); await f2();
        assert.ok(d.got.some((m) => m.cmd === 'stremio_profile' && m.id === 'p2'), 'picked');
        tap('stremio:unlink'); await f2();
        assert.ok(texts().indexOf('Press again to unlink') >= 0, 'asks twice');
        tap('stremio:unlink'); await f2(); await f2();
        assert.ok(texts().indexOf('Link your Stremio account') >= 0, 'unlinked');
        tap('rail:addons'); await f2(); await f2();
        assert.ok(keys().some((k) => /::stremio$/.test(k)), 'a Stremio tile on Addons: ' + keys().slice(0, 14));
    });

    await t('Continue watching: one episode per series, the last one; the next episode from Stremio though not begun; the app to the front asks Stremio', async () => {
        const T = Date.now();
        const items = [{ id: id('sx2'), title: 'SX E2', ms: 1, total: 2700000, done: false, at: T, from: 'stremio', series: id('sx') },
            { id: id('sx1'), title: 'SX E1', ms: 700000, total: 1300000, done: false, at: T - 1000, series: id('sx') },
            { id: id('mv1'), title: 'Just opened', ms: 1, total: 6000000, done: false, at: T - 2000 },
            { id: id('mv2'), title: 'Half a film', ms: 900000, total: 6000000, done: false, at: T - 3000 }];
        s.send({ ev: 'positions', items: items }); await f2();
        tap('rail:home'); await f2(); await f2();
        const tx = texts().join(' | ');
        assert.ok(/SX E2/.test(tx) && !/SX E1/.test(tx) && !/Just opened/.test(tx), tx.slice(0, 600));
    });

    await t('Skip intro: during the intro the service found, a pill that jumps to its end; a file\'s Opening chapter works too', async () => {
        const ep = id('e2ep');
        s.send({ ev: 'state', state: 'playing', id: ep, title: 'Family Matters Again S1 E2' });
        s.send({ ev: 'time', elapsed: 30000, total: 1320000 });
        tap('rail:home'); await f2();
        if (keys().indexOf('rail:player') >= 0) tap('rail:player');
        await f2();
        assert.ok(keys().indexOf('ov:intro') < 0, 'no intro known: no pill');
        s.send({ ev: 'intro', id: ep, from: 20, to: 75 });
        await f2();
        assert.ok(keys().indexOf('ov:intro') >= 0, 'the pill: ' + keys().filter((k) => /^ov:/.test(k)).join(' '));
        assert.ok(texts().indexOf('Skip intro') >= 0, 'its words');
        d.got.length = 0;
        tap('ov:intro'); await f2();
        const sk = d.got.find((m) => m.cmd === 'seek');
        assert.ok(sk && Math.abs(sk.ms - 75000) < 2, 'to the intro\'s end: ' + JSON.stringify(d.got));
        s.send({ ev: 'time', elapsed: 74000, total: 1320000 }); await f2();
        assert.ok(keys().indexOf('ov:intro') < 0, 'gone in the last 2 s of it');
        // a file's chapters: Opening 60-110 s
        s.send({ ev: 'extras', id: ep, chapters: [[0, 'Recap'], [60000, 'Opening'], [110000, 'Episode']], segments: [] });
        s.send({ ev: 'time', elapsed: 80000, total: 1320000 }); await f2();
        d.got.length = 0;
        tap('ov:intro'); await f2();
        assert.ok(d.got.some((m) => m.cmd === 'seek' && Math.abs(m.ms - 110000) < 2), 'to the next chapter: ' + JSON.stringify(d.got));
        s.send({ ev: 'state', state: 'idle' }); await f2();
    });

    console.log(results.join('\n'));
    const failed = results.filter((r) => r.startsWith('FAIL')).length;
    console.log(failed ? failed + ' failed' : 'all passed');
    process.exit(failed ? 1 : 0);
}
main().catch((e) => { console.log(e.stack); process.exit(1); });
