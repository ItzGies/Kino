'use strict';
// SPDX-License-Identifier: GPL-3.0-or-later
// Skip intro (intro.js) on made-up episodes: a 40 s jingle at different times in two of them, a third without it,
// two that share only silence. Each is measured by kinofetch.py's own FFmpeg graph (fp_graph, fp_read) with the
// fetcher's FFmpeg (KINO_FFMPEG, else the system's); the media are made with the system's.   node test/test_intro.js
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const cp = require('child_process');
const intro = require('../intro.js');

const which = (x) => cp.execSync('command -v ' + x, { shell: '/bin/sh' }).toString().trim();
const FF = which('ffmpeg'), FETCH_FF = process.env.KINO_FFMPEG || FF, PY = process.env.KINO_PYTHON || which('python3');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'intro-'));
const results = [];
function t(name, fn) { try { fn(); results.push('ok   ' + name); } catch (e) { results.push('FAIL ' + name + '\n' + (e.stack || e)); } }

// an episode: its own sound, the jingle (or other sound) at `at` s, its own sound again; 300 s
function episode(name, s, at, jingle) {
    const rest = 300 - at - 40;
    const j = jingle ? 'aevalsrc=0.35*sin(2*PI*(220+55*floor(mod(t*2\\,8)))*t)+0.2*sin(2*PI*880*t)*lt(mod(t\\,1)\\,0.3)+0.1*sin(2*PI*(110+20*floor(mod(t\\,5)))*t):d=40:s=48000'
        : 'anoisesrc=d=40:color=brown:seed=' + (s + 50) + ':a=0.3';
    cp.execFileSync(FF, ['-v', 'error', '-y',
        '-f', 'lavfi', '-i', 'aevalsrc=0.3*sin(2*PI*(300+80*sin(t*0.' + (s + 3) + '+' + s + '))*t)+0.05*random(' + s + '):d=' + at + ':s=48000',
        '-f', 'lavfi', '-i', j,
        '-f', 'lavfi', '-i', 'aevalsrc=0.25*sin(2*PI*(' + (200 + 900 * (s % 2)) + '+120*sin(t*0.' + (s + 1) + '))*t)*lt(mod(t\\,' + (s % 3 + 2) + ')\\,1.3)+0.06*random(' + (s + 9) + '):d=' + rest + ':s=48000',
        '-filter_complex', '[0][1][2]concat=n=3:v=0:a=1,aformat=channel_layouts=stereo', '-c:a', 'ac3', path.join(tmp, name + '.mkv')]);
}
function silent(name, src) {
    cp.execFileSync(FF, ['-v', 'error', '-y', '-f', 'lavfi', '-i', 'anullsrc=r=48000:cl=stereo:d=60', '-f', 'lavfi', '-i', src,
        '-filter_complex', '[0][1]concat=n=2:v=0:a=1', '-c:a', 'ac3', path.join(tmp, name + '.mkv')]);
}
// measured as kinofetch.py measures a play from the start
function fp(name) {
    const d = path.join(tmp, name);
    fs.mkdirSync(d, { recursive: true });
    const code = 'import sys, subprocess; sys.argv = ["x"]; sys.path.insert(0, ' + JSON.stringify(path.join(__dirname, '..')) + ')\n' +
        'import kinofetch as k\n' +
        'r = subprocess.run([' + JSON.stringify(FETCH_FF) + ', "-v", "error", "-i", ' + JSON.stringify(path.join(tmp, name + '.mkv')) + ', "-filter_complex", k.fp_graph(0, ' + JSON.stringify(d) + '), "-map", "[fp]", "-c:a", "pcm_s16le", "-f", "null", "-"])\n' +
        'rows = k.fp_read(' + JSON.stringify(d) + ')\n' +
        'open(' + JSON.stringify(path.join(d, 'fp.bin')) + ', "wb").write(bytes(v for r in rows for v in r))\n' +
        'sys.exit(r.returncode)\n';
    cp.execFileSync(PY, ['-I', '-c', code]);
    return fs.readFileSync(path.join(d, 'fp.bin'));
}

episode('e1', 1, 60, true);
episode('e2', 2, 22, true);
episode('e3', 3, 90, false);
silent('s1', 'aevalsrc=0.3*sin(2*PI*400*t*(1+t/400)):d=240:s=48000');
silent('s2', 'anoisesrc=d=240:color=pink:a=0.2');
const F = {};
['e1', 'e2', 'e3', 's1', 's2'].forEach((n) => { F[n] = fp(n); });

t('measured: 0.1 s frames of 6 bands (the first 300 s)', () => {
    assert.strictEqual(F.e1.length, 3000 * intro.BANDS);
});
t('the jingle found in the later episode at 22-62 s, and back the other way at 60-100 s', () => {
    const a = intro.find(F.e2, F.e1), b = intro.find(F.e1, F.e2);
    assert.ok(a && Math.abs(a.from - 22) <= 1 && Math.abs(a.to - 62) <= 1, JSON.stringify(a));
    assert.ok(b && Math.abs(b.from - 60) <= 1 && Math.abs(b.to - 100) <= 1, JSON.stringify(b));
    assert.ok(a.to <= 62.5, 'never past the jingle\'s end (skipping into the episode is worse): ' + a.to);
});
t('no shared jingle: nothing; shared silence alone: nothing', () => {
    assert.strictEqual(intro.find(F.e3, F.e1), null);
    assert.strictEqual(intro.find(F.s2, F.s1), null);
});
t('several earlier episodes: the stretch found, how many agree', () => {
    const r = intro.findAny(F.e2, [F.e3, F.e1, F.s1]);
    assert.ok(r && Math.abs(r.to - 62) <= 1 && r.agree === 1, JSON.stringify(r));
});
t('too little measured (under 25 s): nothing', () => {
    assert.strictEqual(intro.find(F.e2.slice(0, 200 * intro.BANDS), F.e1), null);
});

fs.rmSync(tmp, { recursive: true, force: true });
console.log(results.join('\n'));
const failed = results.filter((r) => r.startsWith('FAIL')).length;
console.log(failed ? failed + ' failed' : 'all passed');
process.exit(failed ? 1 : 0);
