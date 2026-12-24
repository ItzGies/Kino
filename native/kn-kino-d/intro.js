'use strict';
// SPDX-License-Identifier: GPL-3.0-or-later
// intro.js - Skip intro (Kino 0.11): where an episode's intro is, found by comparing the sound of its first minutes
// with earlier episodes of the same series. kinofetch.py measures FP_BANDS frequency bands every 0.1 s (fp.bin: one
// byte per band and frame, -dB 0..120); the intro is the longest stretch that sounds the same in both, as an intro
// does from episode to episode while the rest differs.
//   find(cur, prev) -> {from, to (seconds in cur), len, ratio} | null      cur, prev: Buffers of fp.bin
// "Only when sure": a stretch counts from MIN_S seconds of near-identical sound (silence never counts: a quiet frame
// matches nothing), within the first MAX_START_S, at most MAX_S long. Node 8.
const BANDS = 6, FPS = 10;
const QUIET_DB = 62;          // a frame whose mean is quieter than -62 dB is silence: it matches nothing
const NEAR_DB = 3.5;          // two frames are alike when their band shapes differ by less than this (mean, dB)
const WIN = 30;               // 3 s windows: a stretch is where at least RATIO of a window's frames are alike
const RATIO = 0.75;
const MIN_S = 25, MAX_S = 150, MAX_START_S = 300;
const TOP_OFFSETS = 6, BUCKET_MAX = 24;

function frames(buf) {
    const n = Math.floor(buf.length / BANDS), shape = new Float32Array(n * BANDS), loud = new Uint8Array(n), h = new Int32Array(n);
    for (let i = 0; i < n; i++) {
        let m = 0;
        for (let b = 0; b < BANDS; b++) m += buf[i * BANDS + b];
        m /= BANDS;
        loud[i] = m < QUIET_DB ? 1 : 0;
        for (let b = 0; b < BANDS; b++) shape[i * BANDS + b] = m - buf[i * BANDS + b];   // (dB above the frame's mean: the loudness itself left out)
    }
    // a frame's hash: which neighbouring bands are louder (5 bits) and which bands grew since 0.3 s before (6 bits)
    for (let i = 0; i < n; i++) {
        let x = 0;
        for (let b = 0; b < BANDS - 1; b++) x = (x << 1) | (shape[i * BANDS + b + 1] > shape[i * BANDS + b] ? 1 : 0);
        for (let b = 0; b < BANDS; b++) x = (x << 1) | (i >= 3 && buf[(i - 3) * BANDS + b] > buf[i * BANDS + b] ? 1 : 0);
        h[i] = loud[i] ? x : -1;
    }
    return { n, shape, loud, h, raw: buf };
}
function alike(A, i, B, j) {
    if (!A.loud[i] || !B.loud[j]) return false;
    let s = 0, m = 0;
    for (let b = 0; b < BANDS; b++) {
        s += Math.abs(A.shape[i * BANDS + b] - B.shape[j * BANDS + b]);
        // and the same movement: how each band changed over the last 0.3 s
        if (i >= 3 && j >= 3) m += Math.abs((A.raw[i * BANDS + b] - A.raw[(i - 3) * BANDS + b]) - (B.raw[j * BANDS + b] - B.raw[(j - 3) * BANDS + b]));
    }
    return s / BANDS < NEAR_DB && m / BANDS < NEAR_DB * 1.5;
}
// the offsets (frames of cur minus frames of prev) most voted for by equal hashes
function offsets(C, P) {
    const idx = new Map();
    for (let i = 0; i < P.n; i++) {
        if (P.h[i] < 0) continue;
        const l = idx.get(P.h[i]);
        if (!l) idx.set(P.h[i], [i]); else if (l.length < BUCKET_MAX) l.push(i);
    }
    const votes = new Map();
    for (let j = 0; j < C.n; j++) {
        const l = C.h[j] >= 0 ? idx.get(C.h[j]) : null;
        if (!l) continue;
        for (const i of l) { const d = j - i; votes.set(d, (votes.get(d) || 0) + 1); }
    }
    // neighbouring offsets (a frame's jitter) added together
    const sum = (d) => (votes.get(d - 1) || 0) + (votes.get(d) || 0) + (votes.get(d + 1) || 0);
    return Array.from(votes.keys()).sort((a, b) => sum(b) - sum(a)).slice(0, TOP_OFFSETS * 3)
        .filter((d, k, all) => all.slice(0, k).every((e) => Math.abs(e - d) > 3)).slice(0, TOP_OFFSETS);
}
// along one offset: the longest stretch where 3 s windows are mostly alike (a frame either way allowed)
function stretch(C, P, d) {
    const n = C.n, ok = new Uint8Array(n);
    for (let j = 0; j < n; j++) {
        const i = j - d;
        if (i < 1 || i >= P.n - 1) continue;
        ok[j] = alike(C, j, P, i) || alike(C, j, P, i - 1) || alike(C, j, P, i + 1) ? 1 : 0;
    }
    let best = null, run = -1, sum = 0, hits = 0;
    for (let j = 0; j < n; j++) {
        sum += ok[j];
        if (j >= WIN) sum -= ok[j - WIN];
        const good = j >= WIN - 1 && sum >= RATIO * WIN;
        if (good && run < 0) { run = j - WIN + 1; hits = 0; }
        if (good) hits += ok[j];
        if ((!good || j === n - 1) && run >= 0) {
            const end = good ? j : j - 1;
            // the edges where the sound is alike almost frame by frame (8 of 10): a stray alike frame after the
            // intro does not stretch it (skipping into the episode is worse than a second of intro left)
            const dense = (x, y) => { let c = 0; for (let q = x; q <= y; q++) c += ok[q] || 0; return c >= 8; };
            let a = run, b = end;
            while (a + 9 <= b && !(ok[a] && dense(a, a + 9))) a++;
            while (b - 9 >= a && !(ok[b] && dense(b - 9, b))) b--;
            const len = b - a + 1;
            if (!best || len > best.len) best = { a, b, len, ratio: len > 0 ? Math.min(1, hits / len) : 0 };
            run = -1;
        }
    }
    return best;
}
function find(cur, prev) {
    if (!cur || !prev || cur.length < BANDS * MIN_S * FPS || prev.length < BANDS * MIN_S * FPS) return null;
    const C = frames(cur), P = frames(prev);
    let best = null;
    offsets(C, P).forEach((d) => {
        const s = stretch(C, P, d);
        if (s && (!best || s.len > best.len)) best = Object.assign({ d }, s);
    });
    if (!best) return null;
    const from = best.a / FPS, to = (best.b + 1) / FPS, len = to - from;
    if (len < MIN_S || len > MAX_S || from > MAX_START_S) return null;
    return { from: Math.round(from * 10) / 10, to: Math.round(to * 10) / 10, len: Math.round(len * 10) / 10, ratio: Math.round(best.ratio * 100) / 100 };
}
// with several earlier episodes: the longest stretch found; two that agree within 2 s at the end are surer
function findAny(cur, prevs) {
    const got = prevs.map((p) => find(cur, p)).filter(Boolean).sort((a, b) => b.len - a.len);
    if (!got.length) return null;
    const r = got[0];
    r.agree = got.filter((g) => Math.abs(g.to - r.to) <= 2).length;
    return r;
}
module.exports = { find, findAny, BANDS, FPS, MIN_S };
