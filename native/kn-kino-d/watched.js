'use strict';
// SPDX-License-Identifier: GPL-3.0-or-later
// watched.js - Stremio's "watched episodes" of a series (library item state.watched), as stremio-core's
// stremio-watched-bitfield (MIT): "<anchor video id>:<anchor length>:<base64 of the zlib-packed bits>". A bit per episode, in
// the order of season, episode, release (season 0 first), lowest bit first; the anchor is the last watched one, so the
// bits still fit when episodes were added before it. Pure. Node 8.
const zlib = require('zlib');

const num = (x) => (x === undefined || x === null || x === '' || isNaN(Number(x)) ? null : Number(x));
// the video ids of a series' meta.videos, in the field's order
function order(videos) {
    const seen = {}, LOW = -Infinity;
    const vs = (Array.isArray(videos) ? videos : []).filter((v) => v && typeof v.id === 'string' && !seen[v.id] && (seen[v.id] = true)).map((v, i) => {
        const s = num(v.season), e = num(v.episode) === null ? num(v.number) : num(v.episode), r = Date.parse(v.released);
        const both = s !== null && e !== null;
        return { id: v.id, s: both ? s : LOW, e: both ? e : LOW, r: isFinite(r) ? r : LOW, i: i };
    });
    const by = (a, b) => (a === b ? 0 : a < b ? -1 : 1);
    return vs.sort((a, b) => by(a.s, b.s) || by(a.e, b.e) || by(a.r, b.r) || a.i - b.i).map((v) => v.id);
}
// -> [true|false per id], or null when the field cannot be read against these ids (its anchor is not among them)
function decode(field, ids) {
    if (typeof field !== 'string' || field.length > 20000) return null;
    const p = field.split(':');
    if (p.length < 3) return null;
    let bits;
    try { bits = zlib.inflateSync(Buffer.from(p.pop(), 'base64')); } catch (e) { return null; }
    const len = Number(p.pop()), at = ids.indexOf(p.join(':'));
    if (!(len >= 0) || at < 0) return null;
    const off = len - at - 1;
    return ids.map((id, i) => { const k = i + off; return k >= 0 && k < bits.length * 8 && ((bits[k >> 3] >> (k & 7)) & 1) === 1; });
}
function encode(seen, ids) {
    const bits = Buffer.alloc(Math.ceil(ids.length / 8));
    let last = 0;
    ids.forEach((id, i) => { if (seen[i]) { bits[i >> 3] |= 1 << (i & 7); last = i; } });
    return (ids.length ? ids[last] : 'undefined') + ':' + (last + 1) + ':' + zlib.deflateSync(bits, { level: 6 }).toString('base64');
}
// the field with these ids watched too; as it was when it cannot be read (never emptied)
function add(field, ids, more) {
    const seen = field ? decode(field, ids) : ids.map(() => false);
    if (!seen || !more.some((id) => ids.indexOf(id) >= 0 && !seen[ids.indexOf(id)])) return field || null;
    more.forEach((id) => { const i = ids.indexOf(id); if (i >= 0) seen[i] = true; });
    return encode(seen, ids);
}
module.exports = { order, decode, encode, add };
