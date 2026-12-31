'use strict';
// SPDX-License-Identifier: GPL-3.0-or-later
// mgu-deploy "activate" (every install, before the check): node.gz -> bin/node, in the version's folder. Its sha256 must
// be node.sha256's; one that is there already and right is left. Runs on the head unit's own Node 8.
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');
const crypto = require('crypto');

const at = (p) => path.join(__dirname, p), to = at('bin/node'), part = to + '.part';
const want = fs.readFileSync(at('node.sha256'), 'utf8').trim();
const fail = (e) => { try { fs.unlinkSync(part); } catch (x) { /* none */ } console.error(e.message); process.exit(1); };
const hash = (s, done) => { const h = crypto.createHash('sha256'); s.on('error', () => done(null)).on('data', (d) => h.update(d)).on('end', () => done(h.digest('hex'))); };

hash(fs.createReadStream(to), (have) => {
    if (have === want) { fs.chmodSync(to, 0o755); return console.log(JSON.stringify({ status: 'Node.js was unpacked already' })); }
    try { fs.mkdirSync(at('bin')); fs.chmodSync(at('bin'), 0o755); } catch (e) { if (e.code !== 'EEXIST') return fail(e); }
    const h = crypto.createHash('sha256'), un = zlib.createGunzip(), out = fs.createWriteStream(part, { mode: 0o755 });
    un.on('data', (d) => h.update(d));
    [fs.createReadStream(at('node.gz')).on('error', fail).pipe(un), out].forEach((s) => s.on('error', fail));
    un.pipe(out).on('close', () => {
        try {
            const got = h.digest('hex');
            if (got !== want) throw new Error('node.gz unpacks to ' + got + ', not ' + want);
            const fd = fs.openSync(part, 'r+'); fs.fsyncSync(fd); fs.closeSync(fd);
            fs.chmodSync(part, 0o755);
            fs.renameSync(part, to);
            console.log(JSON.stringify({ status: 'Node.js unpacked' }));
        } catch (e) { fail(e); }
    });
    return undefined;
});
