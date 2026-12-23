const tz = require(require('path').join(__dirname, '..', '..', 'apps', 'kn_kino', 'tz.js'));
const assert = require('assert');
const u = (s) => Date.parse(s);
// EU 2026: 29 March 01:00 UTC, 25 October 01:00 UTC
assert.strictEqual(tz.hhmm('brussels', u('2026-12-23T18:36:00Z')), '19:36');
assert.strictEqual(tz.hhmm('brussels', u('2026-03-29T00:59:00Z')), '01:59');
assert.strictEqual(tz.hhmm('brussels', u('2026-03-29T01:00:00Z')), '03:00');
assert.strictEqual(tz.hhmm('brussels', u('2026-10-25T00:59:00Z')), '02:59');
assert.strictEqual(tz.hhmm('brussels', u('2026-10-25T01:00:00Z')), '02:00');
assert.strictEqual(tz.hhmm('london', u('2026-07-01T12:00:00Z')), '13:00');
// US 2026: 8 March 2:00 EST (07:00Z), 1 November 2:00 EDT (06:00Z)
assert.strictEqual(tz.hhmm('newyork', u('2026-03-08T06:59:00Z')), '01:59');
assert.strictEqual(tz.hhmm('newyork', u('2026-03-08T07:00:00Z')), '03:00');
assert.strictEqual(tz.hhmm('newyork', u('2026-11-01T05:59:00Z')), '01:59');
assert.strictEqual(tz.hhmm('newyork', u('2026-11-01T06:00:00Z')), '01:00');
assert.strictEqual(tz.hhmm('phoenix', u('2026-07-01T12:00:00Z')), '05:00');
// AU 2026: summer ends 5 April 3:00 AEDT (16:00Z 4 Apr), starts 4 October 2:00 AEST (16:00Z 3 Oct)
assert.strictEqual(tz.hhmm('sydney', u('2026-04-04T15:59:00Z')), '02:59');
assert.strictEqual(tz.hhmm('sydney', u('2026-04-04T16:00:00Z')), '02:00');
assert.strictEqual(tz.hhmm('sydney', u('2026-10-03T15:59:00Z')), '01:59');
assert.strictEqual(tz.hhmm('sydney', u('2026-10-03T16:00:00Z')), '03:00');
assert.strictEqual(tz.hhmm('india', u('2026-01-01T00:00:00Z')), '05:30');
assert.strictEqual(tz.hhmm('off'), '');
assert.strictEqual(tz.hhmm('nowhere'), '');
console.log('tz ok');
