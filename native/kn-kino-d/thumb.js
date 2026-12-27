'use strict';
// node22 thumb.js <id> [--lease <path>]: i.ytimg.com's mqdefault.jpg as 320x180 RGBA (230400 bytes) on stdout.
// node22 thumb.js --avatar <url> [--lease <path>]: a commenter's picture (YouTube's image hosts only) as 64x64 RGBA.
// node22 thumb.js --url <https url> [--lease <path>]: Kino: an addon's picture (a background, an episode still or a
// poster; JPEG or WebP) as 320x180 RGBA. A tall picture (a poster) sits in the middle of a dark band, a wide one fills the tile.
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

// WebP (many of Stremio's posters, 27 Dec 2026: 18 of its top 40): libwebp's decoder as WebAssembly, loaded at the first
const isWebp = (b) => b.length > 16 && b.toString('latin1', 0, 4) === 'RIFF' && b.toString('latin1', 8, 12) === 'WEBP';
let webpMod = null;
function webp() {
    if (!webpMod) {
        const dir = require('path').join(__dirname, 'vendor', 'webp-wasm');
        webpMod = import(require('url').pathToFileURL(require('path').join(dir, 'webp_dec.mjs')).href)
            .then((m) => m.default({ wasmBinary: require('fs').readFileSync(require('path').join(dir, 'webp_dec.wasm')) }));
        webpMod.catch(() => { webpMod = null; });
    }
    return webpMod;
}
// the size a WebP says it has (VP8X, VP8, VP8L), before anything is decoded; null: not one of them
function webpSize(b) {
    const kind = b.toString('latin1', 12, 16);
    if (b.length < 30) return null;
    if (kind === 'VP8X') return [b.readUIntLE(24, 3) + 1, b.readUIntLE(27, 3) + 1];
    if (kind === 'VP8 ') return [b.readUInt16LE(26) & 0x3fff, b.readUInt16LE(28) & 0x3fff];
    if (kind === 'VP8L') { const v = b.readUInt32LE(21); return [(v & 0x3fff) + 1, ((v >>> 14) & 0x3fff) + 1]; }
    return null;
}
// a picture's bytes -> what thumbRgba takes: the JPEG as it is, a WebP decoded
function readable(b) {
    if (!isWebp(b)) return Promise.resolve(b);
    const s = webpSize(b);
    if (!s || s[0] * s[1] > 12e6) return Promise.reject(new Error('webp: ' + (s ? s.join('x') + ' is too big' : 'not understood')));
    return webp().then((m) => {
        const r = m.decode(b);
        if (!r) throw new Error('webp: not decoded');
        return { width: r.width, height: r.height, data: r.data };
    });
}

function thumbRgba(jpeg, w, h, fit) {
    w = w || W; h = h || H;
    const img = jpeg.data ? jpeg : decode(jpeg, { useTArray: true, formatAsRGBA: true, maxResolutionInMP: 12, maxMemoryUsageInMB: 128 });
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

module.exports = { thumbRgba, readable, uplinkLookup, avatarWhere };

// one picture: argv-style args ([id] | ['--url'|'--poster'|'--avatar', url] [, '--lease', path]) -> RGBA
function job(a) {
    const av = a[0] === '--avatar', poster = a[0] === '--poster', url = a[0] === '--url' || poster, id = av || url ? null : a[0];
    const um = url ? /^https:\/\/([a-z0-9.-]{1,253})(:\d{1,5})?(\/[^\s]{0,1500})$/i.exec(a[1] || '') : null;
    const where = av ? avatarWhere(a[1]) : url ? (um ? [um[1], um[3]] : null) : ['i.ytimg.com', '/vi/' + id + '/mqdefault.jpg'];
    const li = a.indexOf('--lease');
    if (av || url ? !where : !/^[A-Za-z0-9_-]{11}$/.test(id || '')) return Promise.reject(new Error(av ? 'bad avatar' : url ? 'bad url' : 'bad id'));
    if (li > 0 && !a[li + 1]) return Promise.reject(new Error('--lease needs a path'));
    return fetchJpeg(where[0], where[1], uplinkLookup(li > 0 ? a[li + 1] : undefined), proxy.fromEnv(), url ? 0 : undefined).then(readable)
        .then((jpeg) => (av ? thumbRgba(jpeg, AV, AV) : poster ? thumbRgba(jpeg, PW, PH, 'cover') : thumbRgba(jpeg, W, H, url)));
}

// --serve: one helper for many pictures (a process start is slow on the head unit). Requests on stdin, one JSON line
// each: {n, args}; answers on stdout: a JSON line {n, bytes} then those bytes, or {n, error}. Several at once; stdin's
// end stops it.
function serve() {
    let buf = '';
    process.stdin.setEncoding('utf8');
    process.stdin.on('data', (c) => {
        buf += c;
        let i;
        while ((i = buf.indexOf('\n')) >= 0) {
            const line = buf.slice(0, i);
            buf = buf.slice(i + 1);
            let m;
            try { m = JSON.parse(line); } catch (e) { continue; }
            if (!m || typeof m.n !== 'number' || !Array.isArray(m.args)) continue;
            job(m.args.map(String)).then(
                (b) => process.stdout.write(Buffer.concat([Buffer.from(JSON.stringify({ n: m.n, bytes: b.length }) + '\n'), b])),
                (e) => process.stdout.write(JSON.stringify({ n: m.n, error: String((e && e.message) || e).slice(0, 200) }) + '\n'));
        }
    });
    process.stdin.on('end', () => process.exit(0));
}

module.exports.job = job;

if (require.main === module) {
    const a = process.argv.slice(2);
    if (a[0] === '--serve') serve();
    else job(a).then((b) => process.stdout.write(b, () => process.exit(0)), (e) => { process.stderr.write('thumb: ' + e.message + '\n'); process.exit(1); });
}
