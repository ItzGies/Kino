'use strict';
// node22 thumb.js <id> [--lease <path>]: i.ytimg.com's mqdefault.jpg as 320x180 RGBA (230400 bytes) on stdout.
// node22 thumb.js --avatar <url> [--lease <path>]: a commenter's picture (YouTube's image hosts only) as 64x64 RGBA.
// node22 thumb.js --url <https url> [--lease <path>]: Kino: an addon's picture (a background, an episode still or a
// poster; JPEG) as 320x180 RGBA. A tall picture (a poster) sits in the middle of a dark band, a wide one fills the tile.
// Runs as the fetch uid (env: only the Store's proxy, RT_PROXY; cwd /); the car has no image library, so the JPEG is decoded here.
const https = require('https');
const proxy = require('./proxy.js');
const decode = require('./vendor/jpeg-js/decoder.js');

const PW = 200, PH = 300;   // --poster: a 2:3 poster, cropped to fill
const W = 320, H = 180, MAX = 2 * 1024 * 1024, TIMEOUT_MS = 8000, AV = 64;
// as ytd.js's AVATAR_RE: https, yt3/yt4.ggpht.com or .googleusercontent.com, a plain path
const AVATAR_RE = /^https:\/\/(yt[34]\.(?:ggpht|googleusercontent)\.com)(\/[\w\-/.=~]{1,300})$/;

// as ytd.js's uplinkLookup (Node 8 there); Node 22's autoSelectFamily asks with {all: true}
function uplinkLookup(leaseFile) {
    let servers = [];
    try { servers = (JSON.parse(require('fs').readFileSync(leaseFile || '/run/mgu-uplink/lease.json', 'utf8')).dns || []).filter((x) => typeof x === 'string'); } catch (e) { /* no lease: system resolver */ }
    if (!servers.length) return undefined;
    const r = new (require('dns').Resolver)();
    r.setServers(servers);
    return function (host, opts, cb) {
        if (typeof opts === 'function') { cb = opts; opts = {}; }
        r.resolve4(host, (e, a) => (e ? cb(e) : opts.all ? cb(null, a.map((address) => ({ address, family: 4 }))) : cb(null, a[0], 4)));
    };
}

// via (proxy.js fromEnv's): the TLS through its tunnel, the name looked up there
function fetchJpeg(host, where, lookup, via, hops) {
    return new Promise((resolve, reject) => {
        if (!via) return ask(null);
        return proxy.connect(via, host, 443, { timeoutMs: TIMEOUT_MS, lookup }, (e, sock) => (e ? reject(e)
            : ask(() => require('tls').connect({ socket: sock, servername: host }))));
        function ask(cc) {
            const o = { host, path: where, lookup, headers: { 'user-agent': 'Mozilla/5.0' } };
            if (cc) Object.assign(o, { port: 443, defaultPort: 443, createConnection: cc });
            const req = https.request(o, (res) => {
                // 404 is YouTube's placeholder for private/removed videos. Kino (hops set): https redirects, 3 at most
                const loc = /^https:\/\/([a-z0-9.-]{1,253})(\/[^\s]{0,1500})$/i.exec(String(res.headers.location || ''));
                if (hops !== undefined && hops < 3 && res.statusCode >= 301 && res.statusCode <= 308 && loc) {
                    res.resume();
                    return fetchJpeg(loc[1], loc[2], lookup, via, hops + 1).then(resolve, reject);
                }
                if (res.statusCode !== 200) { res.resume(); return reject(new Error('http ' + res.statusCode)); }
                const parts = [];
                let n = 0;
                res.on('data', (d) => { n += d.length; if (n > MAX) req.destroy(new Error('body over 2 MB')); else parts.push(d); });
                res.on('end', () => resolve(Buffer.concat(parts)));
                res.on('error', reject);
            });
            req.setTimeout(TIMEOUT_MS, () => req.destroy(new Error('timeout')));
            setTimeout(() => req.destroy(new Error('timeout')), TIMEOUT_MS).unref();
            req.on('error', reject);
            req.end();
        }
    });
}

function thumbRgba(jpeg, w, h, fit) {
    w = w || W; h = h || H;
    const img = decode(jpeg, { useTArray: true, formatAsRGBA: true, maxResolutionInMP: 12, maxMemoryUsageInMB: 128 });
    const out = Buffer.alloc(w * h * 4);
    // fit: a picture much taller than the tile is drawn whole, centred, on #141414; else it is cropped to fill
    const tall = fit && fit !== 'cover' && img.width / img.height < (w / h) * 0.75;
    let dx = 0, dw = w, sx0 = 0, sw = img.width, sy0 = 0, sh = img.height;
    if (tall) { dw = Math.round(h * img.width / img.height); dx = Math.floor((w - dw) / 2); }
    else if (fit) {
        if (img.width / img.height > w / h) { sw = img.height * w / h; sx0 = (img.width - sw) / 2; } else { sh = img.width * h / w; sy0 = (img.height - sh) / 2; }
    }
    for (let y = 0; y < h; y++) {
        const sy = Math.min(img.height - 1, Math.floor(sy0 + (y + 0.5) * sh / h));
        for (let x = 0; x < w; x++) {
            const d = (y * w + x) * 4;
            if (x < dx || x >= dx + dw) { out[d] = out[d + 1] = out[d + 2] = 20; out[d + 3] = 255; continue; }
            const s = (sy * img.width + Math.min(img.width - 1, Math.floor(sx0 + (x - dx + 0.5) * sw / dw))) * 4;
            out[d] = img.data[s]; out[d + 1] = img.data[s + 1]; out[d + 2] = img.data[s + 2]; out[d + 3] = 255;
        }
    }
    return out;
}

// an avatar URL -> [host, path at 64 px] (its size suffix, "=s88-c-k-...", replaced), or null when not YouTube's
function avatarWhere(u) {
    const m = AVATAR_RE.exec(String(u || ''));
    return m ? [m[1], m[2].replace(/=[swh]\d+[^/]*$/, '') + '=s' + AV + '-c-k-c0x00ffffff-no-rj'] : null;
}

module.exports = { thumbRgba, uplinkLookup, avatarWhere };

if (require.main === module) {
    const fail = (m) => { process.stderr.write('thumb: ' + m + '\n'); process.exit(1); };
    const a = process.argv.slice(2);
    const av = a[0] === '--avatar', poster = a[0] === '--poster', url = a[0] === '--url' || poster, id = av || url ? null : a[0];
    const um = url ? /^https:\/\/([a-z0-9.-]{1,253})(:\d{1,5})?(\/[^\s]{0,1500})$/i.exec(a[1] || '') : null;
    const where = av ? avatarWhere(a[1]) : url ? (um ? [um[1], um[3]] : null) : ['i.ytimg.com', '/vi/' + id + '/mqdefault.jpg'];
    const li = a.indexOf('--lease');
    if (av || url ? !where : !/^[A-Za-z0-9_-]{11}$/.test(id || '')) fail(av ? 'bad avatar' : url ? 'bad url' : 'bad id');
    if (li > 0 && !a[li + 1]) fail('--lease needs a path');
    fetchJpeg(where[0], where[1], uplinkLookup(li > 0 ? a[li + 1] : undefined), proxy.fromEnv(), url ? 0 : undefined)
        .then((jpeg) => { const b = av ? thumbRgba(jpeg, AV, AV) : poster ? thumbRgba(jpeg, PW, PH, 'cover') : thumbRgba(jpeg, W, H, url); process.stdout.write(b, () => process.exit(0)); })
        .catch((e) => fail(e.message));
}
