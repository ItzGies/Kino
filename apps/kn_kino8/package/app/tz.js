'use strict';
// SPDX-License-Identifier: GPL-3.0-or-later
// Local time for Kino's clock and "Ends at". The head unit's clock runs in UTC and its Node 8 has no time zone data
// (no full ICU), so the zones are a short table: a standard offset and a summer-time rule. The rules:
//   eu  last Sunday of March 01:00 UTC to last Sunday of October 01:00 UTC (every EU zone at the same instant)
//   us  second Sunday of March 02:00 local standard time to first Sunday of November 02:00 local summer time
//   au  first Sunday of October 02:00 local standard time to first Sunday of April 03:00 local summer time (south)
//   ''  no summer time
// The setting `timezone` holds a zone's key; 'off' (the default) shows no clock.

const ZONES = [
    // [key, label, standard offset in minutes, rule]
    ['off', 'Off (no clock)', null, ''],
    ['london', 'London, Dublin, Lisbon', 0, 'eu'],
    ['brussels', 'Brussels, Paris, Amsterdam, Berlin', 60, 'eu'],
    ['helsinki', 'Helsinki, Athens, Bucharest', 120, 'eu'],
    ['istanbul', 'Istanbul, Moscow', 180, ''],
    ['dubai', 'Dubai', 240, ''],
    ['india', 'India', 330, ''],
    ['singapore', 'Singapore, Hong Kong, Perth', 480, ''],
    ['tokyo', 'Tokyo, Seoul', 540, ''],
    ['sydney', 'Sydney, Melbourne', 600, 'au'],
    ['newyork', 'New York, Toronto', -300, 'us'],
    ['chicago', 'Chicago', -360, 'us'],
    ['denver', 'Denver', -420, 'us'],
    ['phoenix', 'Phoenix', -420, ''],
    ['losangeles', 'Los Angeles, Vancouver', -480, 'us'],
    ['utc', 'UTC', 0, ''],
];

const H = 3600000;
// the UTC ms of the n-th Sunday (n 1..; -1: the last) of month m (0..11) of year y, at hour h UTC
function sunday(y, m, n, h) {
    if (n > 0) {
        const first = new Date(Date.UTC(y, m, 1)).getUTCDay();
        return Date.UTC(y, m, 1 + ((7 - first) % 7) + (n - 1) * 7, h);
    }
    const lastDay = new Date(Date.UTC(y, m + 1, 0));
    return Date.UTC(y, m, lastDay.getUTCDate() - lastDay.getUTCDay(), h);
}

function summer(rule, std, t) {
    const y = new Date(t).getUTCFullYear();
    if (rule === 'eu') return t >= sunday(y, 2, -1, 1) && t < sunday(y, 9, -1, 1);
    if (rule === 'us') return t >= sunday(y, 2, 2, 2) - std * 60000 && t < sunday(y, 10, 1, 2) - (std + 60) * 60000;
    if (rule === 'au') return !(t >= sunday(y, 3, 1, 3) - (std + 60) * 60000 && t < sunday(y, 9, 1, 2) - std * 60000);
    return false;
}

function zone(key) { return ZONES.filter((z) => z[0] === key)[0] || null; }

/** the offset from UTC in minutes for zone key at UTC ms t; null: no clock (off, or a key not known) */
function offset(key, t) {
    const z = zone(key);
    if (!z || z[2] === null) return null;
    return z[2] + (summer(z[3], z[2], t === undefined ? Date.now() : t) ? 60 : 0);
}

/** "21:47" for UTC ms t in zone key; '' when the clock is off */
function hhmm(key, t) {
    if (t === undefined) t = Date.now();
    const o = offset(key, t);
    if (o === null) return '';
    const d = new Date(t + o * 60000);
    return ('0' + d.getUTCHours()).slice(-2) + ':' + ('0' + d.getUTCMinutes()).slice(-2);
}

/** the setting's options: [[key, label], ...] */
function options() { return ZONES.map((z) => [z[0], z[1]]); }

module.exports = { offset, hhmm, options, ZONES };
