'use strict';
// iDrive 8: the picture of a film. The kit speaks IterioDev's dialect with the renderer there (gpu.native false,
// gpu.iterio true), and the player asked for `native`: sound without a picture on a car (27 Dec 2026). The kit's own
// RenderClient, its socket's writes kept. KINO_HMI=ID8 on kino_stage.js; run with KINO_HMI=ID7 it checks iDrive 7's.
process.env.KINO_HMI = process.env.KINO_HMI || 'ID8';
process.env.KINO_STAGE_FRESH = '1';
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const { stage } = require('./kino_stage');
const NOTE = /needs the GPU renderer/;

(async () => {
    const s = await stage();
    const g = s.disp.gpu, sent = [], seen = [];
    assert.ok(g, 'a renderer client');
    if (s.ID8) assert.ok(g.iterio && !g.native, 'IterioDev\'s dialect, as on the car');
    const R = require(path.join(s.hu.kitDir, 'record')).Recorder;
    const text = R.prototype.text, video = R.prototype.video;
    let ops = [];
    R.prototype.text = function (x) { seen.push(String(x)); return text.apply(this, arguments); };
    R.prototype.video = function () { ops.push([].slice.call(arguments)); return video.apply(this, arguments); };
    g._write = (b) => { sent.push({ type: b.readUInt32LE(0), body: b.slice(8) }); return true; };
    g.ready = true;
    fs.writeFileSync(process.env.MGU_YT_VIDEO, 'x');
    await s.frame(500);
    s.tap(s.keys().filter((k) => /^h:1:/.test(k))[0]);        // (Continue: plays at once, or its page's Play)
    await s.frame(800);
    if (!s.d.got.some((x) => x.cmd === 'play')) { const k = s.keys().filter((x) => /play|resume/i.test(x))[0]; if (!k) throw new Error('no Play: ' + s.keys().join(' ')); s.tap(k); await s.frame(500); }
    const m = s.d.got.filter((x) => x.cmd === 'play').pop();
    assert.ok(m, 'a play asked');
    s.send({ ev: 'state', state: 'playing', id: m.id, title: 'T', duration_s: 5400 });
    s.send({ ev: 'time', elapsed: 5000, total: 5400000 });
    await s.frame(900);
    seen.length = 0; ops = [];
    s.send({ ev: 'time', elapsed: 6000, total: 5400000 });
    await s.frame(1200);
    const v = sent.filter((x) => x.type === 13);
    assert.strictEqual(v.length, 1, 'the video file named to the renderer once: ' + v.length);
    assert.strictEqual(v[0].body.toString('utf8', 4).replace(/\0+$/, ''), process.env.MGU_YT_VIDEO);
    assert.ok(ops.length > 0 && ops[0][0] === v[0].body.readUInt32LE(0), 'and drawn (op 19) with the same id');
    assert.ok(!seen.some((x) => NOTE.test(x)), 'no word of a missing renderer');
    console.log('ok   ' + process.env.KINO_HMI + ': the picture is named to the renderer and drawn at ' + ops[0].slice(1, 5).map(Math.round).join(','));
    process.exit(0);
})().catch((e) => { console.error('FAIL ' + (e.stack || e)); process.exit(1); });
