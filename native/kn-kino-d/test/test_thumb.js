'use strict';
// node test/test_thumb.js: decodes JPEGs made by ffmpeg (baseline, resampled, progressive via jpegtran),
// then one real thumbnail when online.
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync, spawnSync } = require('child_process');
const { thumbRgba, readable } = require('../thumb.js');

const bin = (n) => ['/opt/homebrew/bin/' + n, '/usr/local/bin/' + n].find((p) => fs.existsSync(p)) || n;
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'thumb-'));
// left half red, right half blue
function jpeg(w, h, name) {
    const f = path.join(tmp, name);
    execFileSync(bin('ffmpeg'), ['-v', 'error', '-f', 'lavfi', '-i', `color=c=red:s=${w / 2}x${h}`, '-f', 'lavfi', '-i', `color=c=blue:s=${w / 2}x${h}`,
        '-filter_complex', 'hstack', '-frames:v', '1', '-q:v', '3', '-huffman', 'optimal', '-y', f]);
    return f;
}
function px(b, x, y) { const i = (y * 320 + x) * 4; return [b[i], b[i + 1], b[i + 2], b[i + 3]]; }
function near(got, want, what) {
    want.forEach((v, i) => assert(Math.abs(got[i] - v) <= 40, `${what}: ${got} not near ${want}`));
}
function check(file, what) {
    const b = thumbRgba(fs.readFileSync(file));
    assert.strictEqual(b.length, 230400, what + ' length');
    near(px(b, 40, 90), [255, 0, 0, 255], what + ' left');
    near(px(b, 280, 90), [0, 0, 255, 255], what + ' right');
    near(px(b, 0, 0), [255, 0, 0, 255], what + ' corner');
    near(px(b, 319, 179), [0, 0, 255, 255], what + ' far corner');
    for (let i = 3; i < b.length; i += 4) assert.strictEqual(b[i], 255, what + ' alpha');
    console.log('ok', what);
}

check(jpeg(320, 180, 'a.jpg'), 'baseline 320x180');
check(jpeg(480, 360, 'b.jpg'), 'baseline 480x360 resampled');
const jt = bin('jpegtran');
if (fs.existsSync(jt)) {
    const p = path.join(tmp, 'p.jpg');
    execFileSync(jt, ['-progressive', '-outfile', p, jpeg(480, 360, 'c.jpg')]);
    assert(fs.readFileSync(p).includes(Buffer.from([0xff, 0xc2])), 'jpegtran made no SOF2');
    check(p, 'progressive 480x360');
} else console.log('skip progressive (no jpegtran)');
assert.throws(() => thumbRgba(Buffer.from('<html>not a jpeg</html>')));

const cli = (args) => spawnSync(process.execPath, [path.join(__dirname, '..', 'thumb.js')].concat(args), { env: {}, cwd: '/', maxBuffer: 1 << 22 });
let r = cli(['bad']);
assert.strictEqual(r.status, 1); assert.strictEqual(r.stdout.length, 0); assert.match(r.stderr.toString(), /^thumb: bad id\n$/);
console.log('ok bad id');

// a WebP poster (many of Stremio's are): left half red, right half blue, 200x300
const WEBP = Buffer.from('UklGRhQBAABXRUJQVlA4IAgBAADwFACdASrIACwBPm02mUkkIyKhIqgAgA2JZ27hdrERgAfgBsWPAPwgowH4AV3/uAABF1Y1h2DP0cPhCR9Jr5WPNqaeGvlY82pp4a+Vjzamnhr5WPNqaeGvlY82pp4a+Vjzamnhr5WPNqaeGvlY82pp4a+Vjzamnhr5WPNqaeGvlY82pp4a+Vjzamnhr5WPNqaeGvlY82pp4a+Vjzamnhr5WPNqaeGvlY82pp4a+VjwwAD+/3A9/I225PAH6zZyA/kB//HvmxaTh8Jya6wCZ7Hv5AHwFSuX/8gP88CFdTzUsu9utrBniTG+CThXEUDCCKBhBFAwgigYQRQMIIoGEEUDCCKBhA4AAAA=', 'base64');
async function webps() {
    const b = thumbRgba(await readable(WEBP), 200, 300, 'cover'), at = (x, y) => [].slice.call(b, (y * 200 + x) * 4, (y * 200 + x) * 4 + 4);
    assert.strictEqual(b.length, 240000);
    near(at(20, 150), [255, 0, 0, 255], 'webp left');
    near(at(180, 150), [0, 0, 255, 255], 'webp right');
    const huge = Buffer.from(WEBP); huge.writeUInt16LE(16383, 26); huge.writeUInt16LE(16383, 28);
    await assert.rejects(readable(huge), /too big/);
    await assert.rejects(readable(WEBP.slice(0, 40)), /webp/);
    const j = Buffer.from([0xff, 0xd8, 0xff]);
    assert.strictEqual(await readable(j), j, 'a JPEG goes on as it is');
    console.log('ok webp');
}
webps().then(online, (e) => { console.error(e); process.exit(1); });
function online() { require('dns').lookup('i.ytimg.com', (e) => {
    if (e) { console.log('skip online (offline)'); return done(); }
    r = cli(['dQw4w9WgXcQ', '--lease', path.join(tmp, 'none.json')]);
    assert.strictEqual(r.status, 0, r.stderr.toString());
    assert.strictEqual(r.stdout.length, 230400);
    console.log('ok online dQw4w9WgXcQ');
    r = cli(['AAAAAAAAAAA']); // no such video: 404 placeholder
    assert.strictEqual(r.status, 1); assert.strictEqual(r.stdout.length, 0); assert.match(r.stderr.toString(), /^thumb: http 404\n$/);
    console.log('ok online 404');
    done();
}); }
function done() { fs.rmSync(tmp, { recursive: true, force: true }); console.log('test_thumb: all ok'); }
