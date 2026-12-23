'use strict';
// handover.js (the same file in kn-kino-d and kn-tube-d): two services on one car, only one plays
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { Handover } = require(process.env.HANDOVER_JS || '../handover.js');

const results = [];
async function t(name, fn) {
    try { await fn(); results.push('ok   ' + name); } catch (e) { results.push('FAIL ' + name + '\n' + (e.stack || e)); }
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function main() {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'kn-handover-'));
    const sa = path.join(dir, 'a.sock'), sb = path.join(dir, 'b.sock');
    const logs = [];
    const mk = (self, mine, theirs, extra) => new Handover(Object.assign({ self: self, mine: mine, theirs: theirs, log: (s) => logs.push(self + ': ' + s) }, extra));

    await t('no other service (no socket): yield and holds answer at once, nothing in the way', async () => {
        const a = mk('kn-kino-d', sa, path.join(dir, 'none.sock'));
        const t0 = Date.now();
        assert.strictEqual(await a.yieldPeer(), null);
        assert.strictEqual(await a.peerHolds(), false);
        assert.ok(Date.now() - t0 < 200);
        assert.strictEqual(a.peer, 'kn-tube-d');
    });

    await t('yield: the other stops, then answers what it was; holds: whether it has the sound', async () => {
        let holds = true, yields = [];
        const b = mk('kn-tube-d', sb, sa, { onYield: async (from) => { yields.push(from); await sleep(150); holds = false; return 'playing'; }, holds: () => holds });
        assert.strictEqual(await b.listen(), true);
        assert.strictEqual((fs.statSync(sb).mode & 0o777).toString(8), '600');
        const a = mk('kn-kino-d', sa, sb);
        assert.strictEqual(await a.peerHolds(), true);
        const t0 = Date.now();
        const r = await a.yieldPeer();
        assert.ok(Date.now() - t0 >= 140, 'waited for the stop');
        assert.deepStrictEqual([r.ev, r.was, yields], ['yielded', 'playing', ['kn-kino-d']]);
        assert.strictEqual(await a.peerHolds(), false);
        assert.ok(logs.some((l) => /kn-kino-d: hand-over: kn-tube-d was playing: stopped, the sound let go/.test(l)), logs.join('\n'));
        b.close();
        assert.ok(!fs.existsSync(sb));
    });

    await t('an idle other answers was null (no log line); a failing stop still answers', async () => {
        const n = logs.length;
        const b = mk('kn-tube-d', sb, sa, { onYield: async () => null, holds: () => false });
        await b.listen();
        const a = mk('kn-kino-d', sa, sb);
        assert.strictEqual((await a.yieldPeer()).was, null);
        assert.strictEqual(logs.length, n);
        b.onYield = async () => { throw new Error('boom'); };
        const r = await a.yieldPeer();
        assert.deepStrictEqual([r.was, r.error], [null, 'boom']);
        b.close();
    });

    await t('an other that never answers: play goes on after yieldMs, said', async () => {
        const b = mk('kn-tube-d', sb, sa, { onYield: () => new Promise(() => {}), holds: () => false });
        await b.listen();
        const a = mk('kn-kino-d', sa, sb, { yieldMs: 300 });
        const t0 = Date.now();
        assert.strictEqual(await a.yieldPeer(), null);
        assert.ok(Date.now() - t0 >= 290 && Date.now() - t0 < 1000);
        assert.ok(logs.some((l) => /did not answer in 300 ms: playing anyway/.test(l)));
        b.close();
    });

    await t('guardSweep: while the other holds the sound the sweep drops nothing; else it runs (also inside the class)', async () => {
        let holds = true;
        const b = mk('kn-tube-d', sb, sa, { onYield: async () => null, holds: () => holds });
        await b.listen();
        const a = mk('kn-kino-d', sa, sb);
        let swept = 0;
        const audio = { dropLeftovers: async function () { swept++; return 2; }, play: async function () { return this.dropLeftovers(); } };
        a.guardSweep(audio);
        a.guardSweep(audio);   // (twice: wrapped once)
        a.guardSweep(undefined);
        a.guardSweep({});
        assert.strictEqual(await audio.dropLeftovers(), 0);
        assert.strictEqual(await audio.play(), 0);   // (a method calling this.dropLeftovers() goes through the guard)
        assert.strictEqual(swept, 0);
        assert.ok(logs.some((l) => /kn-tube-d holds the sound: its connection is not a leftover, none dropped/.test(l)));
        holds = false;
        assert.strictEqual(await audio.dropLeftovers(), 2);
        assert.strictEqual(swept, 1);
        b.close();
        assert.strictEqual(await audio.dropLeftovers(), 2);   // (no other: swept as ever)
    });

    await t('bad lines on the socket are ignored; a line too long closes it', async () => {
        const b = mk('kn-tube-d', sb, sa, { onYield: async () => 'paused', holds: () => true });
        await b.listen();
        const net = require('net');
        const got = await new Promise((resolve) => {
            const c = net.connect(sb);
            let buf = '';
            c.setEncoding('utf8');
            c.on('connect', () => c.write('nonsense\nnull\n{"cmd":"other"}\n{"cmd":"holds"}\n'));
            c.on('data', (d) => { buf += d; if (buf.indexOf('\n') >= 0) { c.destroy(); resolve(buf.trim()); } });
        });
        assert.strictEqual(got, '{"ev":"holds","sound":true}');
        const closed = await new Promise((resolve) => {
            const c = net.connect(sb);
            c.on('connect', () => c.write('x'.repeat(5000)));
            c.on('close', () => resolve(true));
            c.on('error', () => {});
        });
        assert.ok(closed);
        b.close();
    });

    fs.rmSync ? fs.rmSync(dir, { recursive: true, force: true }) : null;
    console.log(results.join('\n'));
    const bad = results.filter((r) => r.startsWith('FAIL')).length;
    console.log(bad ? bad + ' failed' : 'all passed');
    process.exit(bad ? 1 : 0);
}
main();
