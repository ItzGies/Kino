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

    console.log(results.join('\n'));
    const failed = results.filter((r) => r.startsWith('FAIL')).length;
    console.log(failed ? failed + ' failed' : 'all passed');
    process.exit(failed ? 1 : 0);
}
main().catch((e) => { console.log(e.stack); process.exit(1); });
