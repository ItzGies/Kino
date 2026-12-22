'use strict';
// SPDX-License-Identifier: GPL-3.0-or-later
// audio8's wait at the head unit's start: nothing asked of the car until the app is up and the unit has been up 30 s
// (appFloorS), else 150 s (settleS). The unit's uptime is a file the test writes.   node test/id8/test_settle.js
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { fakeCar } = require('./fake_car.js');
const { Audio } = require('../../audio8/index.js');

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'settle-'));
const results = [];
async function t(name, fn) {
    try { await fn(); results.push('ok   ' + name); } catch (e) { results.push('FAIL ' + name + '\n     ' + String(e && e.stack || e).split('\n').slice(0, 6).join('\n     ')); }
}
let n = 0;
function unit(up) {
    const root = path.join(tmp, 'u' + (++n)), gen = path.join(root, 'gen');
    fs.mkdirSync(gen, { recursive: true });
    fs.mkdirSync(path.join(root, 'state'), { recursive: true });
    const car = fakeCar({ start: 'pos' });
    car.write(gen);
    const uptime = path.join(root, 'uptime');
    const setUp = (s) => fs.writeFileSync(uptime, s.toFixed(2) + ' 0.00\n');
    setUp(up);
    const lg = [];
    const a = new Audio({ someip: car.sip, stateDir: path.join(root, 'state'), log: (m) => lg.push(m), uptimeFile: uptime,
        audio8: { srcGen: gen, oapRoot: path.join(root, 'oap'), runDir: path.join(root, 'run'), noSetuid: true, settleS: 150, appFloorS: 30, playerWaitMs: 30, playerAfterMs: 30 } }, {});
    let done = false;
    const p = a.init().then(() => { done = true; });
    return { a, car, setUp, lg, p, done: () => done };
}
const asked = (u) => u.car.sip.built.length;    // proxies made: the car asked

async function main() {
    await t('no app: nothing asked of the car at 60 s (BeeMTube2\'s 150 s stand)', async () => {
        const u = unit(60);
        await sleep(1500);
        assert.ok(!u.done() && asked(u) === 0, 'waiting, no proxy: ' + asked(u));
        assert.ok(/still starting/.test(u.a.unsupported), u.a.unsupported);
        u.setUp(150.5);
        await Promise.race([u.p, sleep(3000)]);
        assert.ok(u.done() && asked(u) > 0, 'asked at 150 s');
    });
    await t('the app up at 60 s: the car is asked at once', async () => {
        const u = unit(60);
        await sleep(300);
        assert.strictEqual(asked(u), 0);
        u.a.appSeen();
        await Promise.race([u.p, sleep(2500)]);
        assert.ok(u.done() && asked(u) > 0, 'asked after the app came');
        assert.ok(u.lg.some((l) => /the app is up: the car's audio may be asked for now/.test(l)), u.lg.join('\n'));
        assert.strictEqual(u.a.unsupported, null);
    });
    await t('the app up at 10 s: the car is asked at 30 s, not before', async () => {
        const u = unit(10);
        u.a.appSeen();
        assert.ok(u.lg.some((l) => /may be asked for in 20 s/.test(l)), u.lg.join('\n'));
        await sleep(1500);
        assert.ok(!u.done() && asked(u) === 0, 'still waiting at 10 s');
        assert.ok(/in 20 s/.test(u.a.why()), u.a.why());
        u.setUp(30.2);
        await Promise.race([u.p, sleep(3000)]);
        assert.ok(u.done() && asked(u) > 0, 'asked at 30 s');
    });
    await t('a unit up long ago (a restarted service): no wait at all', async () => {
        const u = unit(4000);
        await Promise.race([u.p, sleep(2000)]);
        assert.ok(u.done() && asked(u) > 0);
    });
    console.log(results.join('\n'));
    try { fs.rmSync(tmp, { recursive: true, force: true }); } catch (e) { /* left */ }
    process.exit(results.some((r) => r.indexOf('FAIL') === 0) ? 1 : 0);
}
main().catch((e) => { console.error(e); process.exit(1); });
