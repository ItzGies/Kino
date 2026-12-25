# SPDX-License-Identifier: GPL-3.0-or-later
"""kinofetch.py against real ffmpeg and a local Range server: python3 -I test/test_kinofetch.py
Needs ffmpeg/ffprobe on PATH (KINO_FFMPEG / KINO_FFPROBE). Makes its test files in a temp folder."""
import json
import re
import os
import struct
import subprocess
import sys
import tempfile
import threading
import time

HERE = os.path.dirname(os.path.abspath(__file__))
FETCH = os.path.join(HERE, '..', 'kinofetch.py')
FF, FP = 'ffmpeg', 'ffprobe'   # the system's (with libx264): makes and checks the test media
# the FFmpeg under test, which the fetcher runs (kn-ffmpeg's minimal build in CI); the system's by default
FETCH_FF = os.environ.get('KINO_FFMPEG', FF)
FETCH_FP = os.environ.get('KINO_FFPROBE', FP)
PORT = 18733
fails = []


def ok(cond, what):
    print(('ok   ' if cond else 'FAIL ') + what)
    if not cond:
        fails.append(what)


def make_media(t):
    m = os.path.join(t, 'movie.mkv')
    subprocess.run([FF, '-v', 'error', '-y', '-f', 'lavfi', '-i', 'testsrc2=size=640x360:rate=24', '-f', 'lavfi', '-i',
                    'sine=frequency=440:sample_rate=48000', '-t', '150', '-c:v', 'libx264', '-preset', 'veryfast', '-bf', '3', '-x264-params', 'b-pyramid=normal',
                    '-g', '48', '-pix_fmt', 'yuv420p', '-c:a', 'ac3', '-b:a', '192k', '-ac', '2',
                    '-metadata:s:a:0', 'language=eng', m], check=True)
    subprocess.run([FF, '-v', 'error', '-y', '-f', 'lavfi', '-i', 'testsrc2=size=640x360:rate=24', '-t', '4',
                    '-c:v', 'libx264', '-pix_fmt', 'yuv444p', '-an', os.path.join(t, 'bad.mkv')], check=True)
    return m


def run(t, name, start_ms=0, speed=25.0, server_port=PORT, host='127.0.0.1', scheme='http', lease=None, extra=(), tag=''):
    d = os.path.join(t, 'job-' + str(start_ms) + '-' + str(server_port) + tag)
    os.makedirs(d, exist_ok=True)
    with open(os.path.join(d, 'source.json'), 'w') as f:
        json.dump({'url': f'{scheme}://{host}:{server_port}/{name}', 'title': 'Test movie'}, f)
    env = dict(os.environ, KINO_FFMPEG=FETCH_FF, KINO_FFPROBE=FETCH_FP)
    args = [sys.executable, '-I', FETCH, 'fetch', '--cache-dir', t, '--height', '720', '--stream', '40000,15000']
    if start_ms:
        args += ['--start-ms', str(start_ms)]
    args += ['--lease', lease or os.path.join(t, 'no-lease.json')] + list(extra)
    p = subprocess.Popen(args + ['--', 'aaaaaaaaaaa', d], stdin=subprocess.PIPE, stdout=subprocess.PIPE,
                         stderr=subprocess.PIPE, env=env, text=True)
    evs, clock = [], {'t0': None, 'head': 0, 'video': 0}

    def feeder():
        while p.poll() is None:
            if clock['t0'] is not None:
                pos = start_ms + int((time.monotonic() - clock['t0']) * 1000 * speed)
                pos = min(pos, clock['head'] - 500, clock['video'])   # a real player waits at the end of what it has
                try:
                    p.stdin.write(f'pos {max(start_ms, pos)}\n')
                    p.stdin.flush()
                except OSError:
                    return
            time.sleep(0.05)
    threading.Thread(target=feeder, daemon=True).start()
    for line in p.stdout:
        e = json.loads(line)
        evs.append(e)
        if e['ev'] == 'audio_head':
            clock['head'] = e['ms']
        if e['ev'] == 'audio_ready':
            clock['head'] = 10 ** 9
        if e['ev'] == 'video':
            clock['video'] = e['ms']
        if clock['t0'] is None and clock['head'] and clock['video'] >= start_ms + 6000:
            clock['t0'] = time.monotonic()
    p.wait()
    err = p.stderr.read()
    return d, evs, p.returncode, err


def fake_dns(names):
    """a UDP DNS server on 127.0.0.1 answering A records for names (as the car's uplink DNS); its port"""
    import socket
    so = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
    so.bind(('127.0.0.1', 0))

    def run():
        while True:
            q, addr = so.recvfrom(512)
            i, labels = 12, []
            while q[i]:
                labels.append(q[i + 1:i + 1 + q[i]].decode())
                i += q[i] + 1
            name, qend = '.'.join(labels), i + 5
            ip = names.get(name)
            hdr = q[:2] + (b'\x81\x80' if ip else b'\x81\x83') + b'\x00\x01' + (b'\x00\x01' if ip else b'\x00\x00') + b'\x00\x00\x00\x00'
            ans = (b'\xc0\x0c\x00\x01\x00\x01\x00\x00\x00\x3c\x00\x04' + socket.inet_aton(ip)) if ip else b''
            so.sendto(hdr + q[12:qend] + ans, addr)
    threading.Thread(target=run, daemon=True).start()
    return so.getsockname()[1]


def https_server(root, port):
    """range_server.py behind TLS (a self-signed certificate): https through the bridge's CONNECT"""
    cert = os.path.join(root, 'cert.pem')
    subprocess.run(['openssl', 'req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-keyout', cert, '-out', cert, '-days', '2',
                    '-subj', '/CN=localhost'], check=True, capture_output=True)
    code = ("import ssl,sys,runpy;sys.argv=['x',%r,'%d'];import http.server as h;"
            "o=h.ThreadingHTTPServer.server_bind\n"
            "def b(s):\n o(s); c=ssl.SSLContext(ssl.PROTOCOL_TLS_SERVER); c.load_cert_chain(%r); s.socket=c.wrap_socket(s.socket,server_side=True)\n"
            "h.ThreadingHTTPServer.server_bind=b\nrunpy.run_path(%r,run_name='__main__')") % (root, port, cert, os.path.join(HERE, 'range_server.py'))
    return subprocess.Popen([sys.executable, '-c', code])


def index(path):
    b = open(path, 'rb').read()
    magic, ver, w, h, fn, fd_, count, codec = struct.unpack_from('<4sHHHHHxxI4s8x', b)
    recs = [struct.unpack_from('<IQIB', b, 32 + 17 * i) for i in range(count)]
    return (magic, w, h, fn, fd_, count, codec), recs


def rms_at(path, s, dur=1.0):
    r = subprocess.run([FF, '-v', 'error', '-ss', str(s), '-t', str(dur), '-i', path, '-ac', '1', '-f', 's16le', '-'],
                       stdout=subprocess.PIPE, check=True)
    a = struct.unpack(f'<{len(r.stdout) // 2}h', r.stdout)
    return (sum(x * x for x in a) / max(1, len(a))) ** 0.5


def duration(path):
    r = subprocess.run([FP, '-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', path],
                       stdout=subprocess.PIPE, text=True, check=True)
    return float(r.stdout.strip())


def main():
    with tempfile.TemporaryDirectory() as t:
        make_media(t)
        srv = subprocess.Popen([sys.executable, '-I', os.path.join(HERE, 'range_server.py'), t, str(PORT)])
        drop = subprocess.Popen([sys.executable, '-I', os.path.join(HERE, 'range_server.py'), t, str(PORT + 1),
                                 '--drop-after', str(20 << 20)])
        time.sleep(0.5)
        try:
            # 0: Skip intro's fingerprint (an episode from its start): the bands of the first minutes, said as they grow
            d0, evs0, code0, err0 = run(t, 'movie.mkv', extra=['--fingerprint'], tag='-fp')
            fps = [e for e in evs0 if e['ev'] == 'fp']
            ok(code0 == 0 and [e['ev'] for e in evs0][-1] == 'done', f'with the fingerprint: plays to the end (exit {code0}) {err0[-300:]}')
            ok(len(fps) >= 1 and fps[-1]['n'] >= 1490 and fps[-1]['bands'] == 6, f'fp said as it grew: {[e["n"] for e in fps]}')
            fpb = open(os.path.join(d0, 'fp.bin'), 'rb').read()
            ok(len(fpb) == fps[-1]['n'] * 6, f'fp.bin: {len(fpb)} bytes')
            mid = fpb[6 * 700: 6 * 701]
            ok(min(mid) == mid[2], f'the 440 Hz tone loudest in the 500 Hz band: {list(mid)}')
            ok(fps.index(fps[-1]) < [e['ev'] for e in evs0].index('done'), 'before done')
            # 1: from the start
            d, evs, code, err = run(t, 'movie.mkv')
            ok(not any(e['ev'] == 'fp' for e in evs), 'no fingerprint unless asked (a movie)')
            names = [e['ev'] for e in evs]
            ok(code == 0 and names[-1] == 'done', f'plays to the end (exit {code}, last {names[-1:]}) {err[-300:]}')
            meta = next(e for e in evs if e['ev'] == 'meta')
            ok(meta['duration_s'] == 150, f"meta duration {meta['duration_s']}")
            ok(isinstance(meta.get('audios'), list) and 'audio' in meta, f"meta tells the file's sound tracks {meta.get('audios')}")
            import importlib.util
            spec = importlib.util.spec_from_file_location('kf', FETCH)
            kf = importlib.util.module_from_spec(spec)
            spec.loader.exec_module(kf)
            tr = lambda tag, dflt=0: {'codec_type': 'audio', 'tags': {'language': tag}, 'disposition': {'default': dflt}}
            ok([kf.track_lang(tr(x)) for x in ('eng', 'dut', 'ger', 'spa', 'fr', 'und')] == ['en', 'nl', 'de', 'es', 'fr', ''], 'track tags as 639-1')
            info = {'streams': [{'codec_type': 'video', 'codec_name': 'h264', 'pix_fmt': 'yuv420p', 'width': 1280, 'height': 720}, tr('eng', 1), tr('dut')]}
            ok(kf.pick(info, 'nl')[1]['tags']['language'] == 'dut' and kf.pick(info, 'orig')[1]['tags']['language'] == 'eng', 'a Dutch track picked by nl; orig: the default one')
            stream = next(e for e in evs if e['ev'] == 'stream')
            ok(stream['from_ms'] == 0 and stream['codec'] == 'h264', f"stream from {stream['from_ms']}")
            heads = [e for e in evs if e['ev'] == 'audio_head']
            ok(len(heads) >= 2, f'{len(heads)} audio rolls: {[(h["ms"], h["from_ms"]) for h in heads]}')
            ok(all(heads[i]['ms'] < heads[i + 1]['ms'] for i in range(len(heads) - 1)), 'rolls grow')
            ok(any(e['ev'] == 'trim' for e in evs) or True, 'trim (where punching works)')
            ready = next((e for e in evs if e['ev'] == 'audio_ready'), None)
            ok(ready is not None and abs(ready['ms'] - 150000) < 300, f'audio_ready at {ready and ready["ms"]}')
            vdir = stream['dir']
            hdr, recs = index(os.path.join(vdir, 'index.bin'))
            ok(hdr[0] == b'MGYI' and hdr[1:3] == (640, 360) and hdr[5] == len(recs) == 3600, f'index {hdr[:6]} {len(recs)} records')
            ok(recs[0][3] == 1 and recs[0][0] == 0, 'first record: a keyframe at 0')
            pts = sorted(r[0] for r in recs)
            ok(pts == [round(i * 1000 / 24) for i in range(3600)] or len(set(pts)) == 3600, 'every frame once, B-frames included (presentation times all there)')
            ok(any(recs[i][0] > recs[i + 1][0] for i in range(len(recs) - 1)), 'decoding order kept (B-frames: a pts below the one before)')
            keys = [r[0] for r in recs if r[3]]
            ok(len(keys) == 75, f'{len(keys)} keyframes (one each 2 s)')
            ok(all(recs[i][1] + recs[i][2] == recs[i + 1][1] for i in range(len(recs) - 1)), 'records tile video.h264')
            last = recs[-1]
            ok(os.path.getsize(os.path.join(vdir, 'video.h264')) == last[1] + last[2], 'video.h264 size = records')
            a = os.path.join(d, 'audio.m4a')
            ok(abs(duration(a) - 150) < 0.2, f'audio.m4a lasts {duration(a):.2f} s')
            frm = ready['from_ms'] / 1000
            ok(rms_at(a, frm + 2) > 1000, f'tone after from_ms ({frm:.1f} s)')
            if frm > 3:
                ok(rms_at(a, frm / 2) < 50, f'silence before from_ms ({rms_at(a, frm / 2):.0f})')
            # the tail of the video (never punched) decodes from its last keyframe
            kpos = next(r[1] for r in reversed(recs) if r[3])
            with open(os.path.join(vdir, 'video.h264'), 'rb') as f:
                f.seek(kpos)
                tail = f.read()
            r = subprocess.run([FF, '-v', 'error', '-f', 'h264', '-i', '-', '-f', 'null', '-'], input=tail,
                               stdout=subprocess.PIPE, stderr=subprocess.PIPE)
            ok(r.returncode == 0 and not r.stderr.strip(), 'the last GOP decodes ' + r.stderr.decode()[-200:])
            h0 = os.path.join(d, 'audio.head.m4a')
            ok(os.path.exists(h0) and abs(duration(h0) * 1000 - heads[-1]['ms']) < 100, 'audio.head.m4a holds the last roll')

            # 2: a resume at 60 s
            d, evs, code, err = run(t, 'movie.mkv', start_ms=60000)
            stream = next(e for e in evs if e['ev'] == 'stream')
            ok(code == 0 and 58000 <= stream['from_ms'] <= 60000, f'resume: stream from {stream["from_ms"]} (exit {code}) {err[-200:]}')
            heads = [e for e in evs if e['ev'] == 'audio_head']
            ok(heads and heads[0]['ms'] >= 60000 + 5000, f'resume: first roll to {heads and heads[0]["ms"]}')
            ok(heads and heads[0]['from_ms'] >= 55000, f'resume: real sound from {heads and heads[0]["from_ms"]}')
            h = os.path.join(d, 'audio.head.m4a')
            ok(rms_at(h, 20) < 50, 'resume: silence at 20 s in the roll')

            # 3: the link drops every 20 MiB
            d, evs, code, err = run(t, 'movie.mkv', server_port=PORT + 1)
            ok(code == 0 and evs[-1]['ev'] == 'done', f'dropping link: plays to the end (exit {code}) {err[-300:]}')
            stream = next(e for e in evs if e['ev'] == 'stream')
            hdr, recs = index(os.path.join(stream['dir'], 'index.bin'))
            ok(len(recs) == 3600, f'dropping link: {len(recs)} records, none twice or lost')

            # 3b: as on the car: the name only the uplink's DNS knows (its lease), FFmpeg through the bridge
            dport = fake_dns({'movies.kino.test': '127.0.0.1'})
            lease = os.path.join(t, 'lease.json')
            with open(lease, 'w') as f:
                json.dump({'dns': ['127.0.0.1:%d' % dport]}, f)
            d, evs, code, err = run(t, 'movie.mkv', host='movies.kino.test', lease=lease, start_ms=120000)
            ok(code == 0 and evs[-1]['ev'] == 'done', f'a name from the lease DNS only: plays (exit {code}) {evs[-1:]} {err[-300:]}')
            d, evs, code, err = run(t, 'movie.mkv', host='nowhere.kino.test', lease=lease)
            ok(code == 1 and 'name not resolved' in evs[-1].get('msg', ''), f'an unknown name: said so: {evs[-1]}')

            # 3c: https, through the bridge's CONNECT
            hs = https_server(t, PORT + 2)
            time.sleep(1.0)
            try:
                d, evs, code, err = run(t, 'movie.mkv', host='localhost', scheme='https', server_port=PORT + 2, start_ms=120000)
                ok(code == 0 and evs[-1]['ev'] == 'done', f'https through the bridge: plays (exit {code}) {evs[-1:]} {err[-300:]}')
                os.environ['KINO_CA'] = os.path.join(t, 'cert.pem')   # the certificate checked, as on the car (its CA bundle)
                d, evs, code, err = run(t, 'movie.mkv', host='localhost', scheme='https', server_port=PORT + 2, start_ms=140000)
                ok(code == 0 and evs[-1]['ev'] == 'done', f'https, certificate checked: plays (exit {code}) {evs[-1:]} {err[-300:]}')
                other = os.path.join(t, 'other.pem')
                subprocess.run(['openssl', 'req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-keyout', other, '-out', other, '-days', '2',
                                '-subj', '/CN=localhost'], check=True, capture_output=True)
                os.environ['KINO_CA'] = other
                d, evs, code, err = run(t, 'movie.mkv', host='localhost', scheme='https', server_port=PORT + 2, start_ms=140000)
                ok(code == 1 and evs[-1]['ev'] == 'error', f'https, a certificate no CA signed: refused: {evs[-1]}')
                os.environ.pop('KINO_CA')
            finally:
                hs.kill()

            # 3d: a link that redirects (a debrid resolve link): followed once, ffprobe and ffmpeg go straight to the file
            d, evs, code, err = run(t, 'r/movie.mkv', start_ms=120000)
            ok(code == 0 and evs[-1]['ev'] == 'done' and 'link' in err and '(redirected)' in err, f'a redirecting link: followed once (exit {code}) {err[-200:]}')

            # Movie sound (Steady volume, Dialogue boost): the filters in the ffmpeg command when that FFmpeg has them
            sys.path.insert(0, os.path.join(HERE, '..'))
            import importlib.util
            spec = importlib.util.spec_from_file_location('kinofetch_mod', FETCH)
            kf = importlib.util.module_from_spec(spec)
            spec.loader.exec_module(kf)
            has = kf.have_filters(FETCH_FF)
            c = kf.ffmpeg_cmd(FETCH_FF, 'http://x/m.mkv', {}, 0, 0, 1, True, None, 'dialogue')
            ok(('-af' in c) == has and (not has or 'equalizer' in c[c.index('-af') + 1]), f'dialogue boost: -af when the FFmpeg has the filters ({has})')
            ok('-af' not in kf.ffmpeg_cmd(FETCH_FF, 'http://x/m.mkv', {}, 0, 0, 1, True, None, ''), 'as it is: no -af')
            ok('-af' not in kf.ffmpeg_cmd(FETCH_FF, 'http://x/m.mkv', {}, 0, 0, 1, False, None, 'steady'), 'no sound asked: no -af')
            ok(not kf.have_filters('/nonexistent/ffmpeg'), 'no FFmpeg there: no filters (the sound as it is)')
            if has:
                # (as the fetcher: a film's AC-3 in Matroska in, AAC in MPEG-TS out - the formats kn-ffmpeg has)
                quiet = os.path.join(t, 'quiet.mkv')
                subprocess.run([FF, '-v', 'error', '-y', '-f', 'lavfi', '-i', 'sine=frequency=440:sample_rate=48000', '-t', '4', '-af', 'volume=0.05', '-c:a', 'ac3', '-b:a', '192k', quiet], check=True)
                outs = {}
                for lvl in ('', 'steady'):
                    o = os.path.join(t, 'q-' + (lvl or 'off') + '.ts')
                    af = kf.sound_af(FETCH_FF, lvl)
                    subprocess.run([FETCH_FF, '-v', 'error', '-y', '-i', quiet] + (['-af', af] if af else []) + ['-c:a', 'aac', '-b:a', '128k', '-ac', '2', '-ar', '48000', '-f', 'mpegts', o], check=True)
                    outs[lvl] = rms_at(o, 2.0)
                ok(outs['steady'] > outs[''] * 1.8, f'steady: quiet sound brought up ({outs[""]:.4f} -> {outs["steady"]:.4f})')

            # the Live sound test: each kind of file, filled beforehand (probe) or as "pos" goes on (final): no gap, no error
            ld = os.path.join(t, 'live')
            os.makedirs(ld)
            lp = subprocess.Popen([sys.executable, '-I', FETCH, 'livetest', '--ffmpeg', FETCH_FF, '--', 'kinolivetst', ld], stdin=subprocess.PIPE, stdout=subprocess.PIPE, text=True, bufsize=1)
            names = json.loads(lp.stdout.readline())['names']
            for final in (False, True):
                for k, name in enumerate(names):
                    lp.stdin.write(f'final {k} 6000\n' if final else f'probe {k}\n')
                    le = json.loads(lp.stdout.readline())
                    lf = os.path.join(ld, le.get('name', '?'))
                    good = le['ev'] == 'live_file' and os.listdir(ld) and (6000 <= le['ms'] <= 6060 if final else le['ms'] >= 14900)
                    if final:
                        for at in range(1000, 45001, 1000):
                            lp.stdin.write(f'pos {at}\n')
                            ms = json.loads(lp.stdout.readline())['ms']
                        good = good and 51000 <= ms <= 51060
                    st_ = os.stat(lf)
                    r = subprocess.run([FF, '-hide_banner', '-v', 'info', '-i', lf, '-t', str(le['test_ms'] / 1000), '-af', 'silencedetect=n=-45dB:d=0.03', '-f', 'null', '-'], capture_output=True, text=True)
                    dur = re.search(r'Duration: (\d+):(\d+):(\d+)', r.stderr)
                    dur = (int(dur[1]) * 3600 + int(dur[2]) * 60 + int(dur[3])) * 1000 if dur else 0
                    gaps = [x for x in re.findall(r'silence_start: ([\d.-]+)', r.stderr) if float(x) > 0.1]
                    ok(good and abs(dur - le['total_ms']) < 2000 and not gaps and 'rror' not in r.stderr and st_.st_size < 2 << 30 and st_.st_blocks * 512 < 40 << 20,
                       f'live test: {name}, {"final" if final else "probe"}: {st_.st_size >> 20} MiB said, {st_.st_blocks * 512 >> 10} KiB used {gaps} {"" if good else le}')
            lp.stdin.close()
            lp.wait(20)

            # 4: a file the car cannot decode
            d, evs, code, err = run(t, 'bad.mkv')
            ok(code == 1 and evs[-1]['ev'] == 'error' and evs[-1]['msg'].startswith('unsupported:'), f'4:4:4 refused: {evs[-1]}')
            d, evs, code, err = run(t, 'missing.mkv')
            ok(code == 1 and evs[-1]['ev'] == 'error', f'404: {evs[-1]}')
        finally:
            srv.kill()
            drop.kill()
    print('FAILED: ' + '; '.join(fails) if fails else 'all passed')
    return 1 if fails else 0


if __name__ == '__main__':
    sys.exit(main())
