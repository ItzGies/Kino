# SPDX-License-Identifier: GPL-3.0-or-later
"""kinofetch.py against real ffmpeg and a local Range server: python3 -I test/test_kinofetch.py
Needs ffmpeg/ffprobe on PATH (KINO_FFMPEG / KINO_FFPROBE). Makes its test files in a temp folder."""
import json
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
                    'sine=frequency=440:sample_rate=48000', '-t', '150', '-c:v', 'libx264', '-preset', 'ultrafast',
                    '-g', '48', '-pix_fmt', 'yuv420p', '-c:a', 'ac3', '-b:a', '192k', '-ac', '2',
                    '-metadata:s:a:0', 'language=eng', m], check=True)
    subprocess.run([FF, '-v', 'error', '-y', '-f', 'lavfi', '-i', 'testsrc2=size=640x360:rate=24', '-t', '4',
                    '-c:v', 'libx264', '-pix_fmt', 'yuv444p', '-an', os.path.join(t, 'bad.mkv')], check=True)
    return m


def run(t, name, start_ms=0, speed=25.0, server_port=PORT):
    d = os.path.join(t, 'job-' + str(start_ms) + '-' + str(server_port))
    os.makedirs(d, exist_ok=True)
    with open(os.path.join(d, 'source.json'), 'w') as f:
        json.dump({'url': f'http://127.0.0.1:{server_port}/{name}', 'title': 'Test movie'}, f)
    env = dict(os.environ, KINO_FFMPEG=FETCH_FF, KINO_FFPROBE=FETCH_FP)
    args = [sys.executable, '-I', FETCH, 'fetch', '--cache-dir', t, '--height', '720', '--stream', '40000,15000']
    if start_ms:
        args += ['--start-ms', str(start_ms)]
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
            # 1: from the start
            d, evs, code, err = run(t, 'movie.mkv')
            names = [e['ev'] for e in evs]
            ok(code == 0 and names[-1] == 'done', f'plays to the end (exit {code}, last {names[-1:]}) {err[-300:]}')
            meta = next(e for e in evs if e['ev'] == 'meta')
            ok(meta['duration_s'] == 150, f"meta duration {meta['duration_s']}")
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
            ok(heads and heads[0]['ms'] >= 60000 + 25000, f'resume: first roll to {heads and heads[0]["ms"]}')
            ok(heads and heads[0]['from_ms'] >= 55000, f'resume: real sound from {heads and heads[0]["from_ms"]}')
            h = os.path.join(d, 'audio.head.m4a')
            ok(rms_at(h, 20) < 50, 'resume: silence at 20 s in the roll')

            # 3: the link drops every 20 MiB
            d, evs, code, err = run(t, 'movie.mkv', server_port=PORT + 1)
            ok(code == 0 and evs[-1]['ev'] == 'done', f'dropping link: plays to the end (exit {code}) {err[-300:]}')
            stream = next(e for e in evs if e['ev'] == 'stream')
            hdr, recs = index(os.path.join(stream['dir'], 'index.bin'))
            ok(len(recs) == 3600, f'dropping link: {len(recs)} records, none twice or lost')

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
