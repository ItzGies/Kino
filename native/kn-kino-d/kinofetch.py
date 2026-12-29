#!/usr/bin/env python3
# SPDX-License-Identifier: GPL-3.0-or-later
"""kn-kino-d on-car fetcher: one HTTP(S) video file (an MKV or MP4 from a Stremio addon) -> what ytdec and the car's
MediaPlayer play. The MP4 writer and the window/punch logic come from RideTube's ytfetch.py (GPL-3.0-or-later).

  kinofetch.py fetch <id> <dir> --stream AHEAD_MS,BEHIND_MS [--video-dir D] [--budget N] [--start-ms N] [--video-only]
                     [--ffmpeg P] [--ffprobe P] [--lang xx]       (ytfetch.py's other options are taken and ignored)
  kinofetch.py probe <url>        the owner's test: is this file playable on the car? (JSON on stdout)
  kinofetch.py livetest <id> <dir> --stream 0,0    the Live sound test: its sound files, filled as they play
  kinofetch.py check              offline self-test (ffmpeg runs, the silent AAC frame can be made)

The source, {url, headers?: {name: value}, title?, lang?}: the first line of stdin with --src-stdin (the daemon's way:
a debrid link carries a token, so it never touches the disk), else <dir>/source.json (tests, the owner by hand).

One ffmpeg reads the file from --start-ms (ranged HTTP, it reconnects by itself) and writes MPEG-TS to a pipe: the H.264
video copied as it is (Annex-B), the chosen audio track re-encoded as AAC-LC 48 kHz stereo. This script demuxes it:

- video -> <video dir>/video.h264(.part) + index.bin (MGYI, ytdec's index) exactly as ytfetch.py writes them, paced by
  the daemon's "pos <ms>" lines (AHEAD_MS past playback at most) and hole-punched BEHIND_MS behind it.
- audio -> <dir>/audio.raw (raw AAC frames) and, from it, complete MP4 files for the car's player, which only plays
  whole files (MediaPlayer.playFile). A movie's audio cannot be fetched on its own (it is interleaved with the video),
  so the audio is handed over in rolls: audio.head.m4a is rewritten (rename: the player keeps its old file) each time
  playback nears its end, and audio.m4a once the file is fetched to its end. Every file starts at 0 ms: the time before
  from_ms is silent AAC frames (6 bytes each), so the player's clock is the movie's clock and the daemon's seeks work
  unchanged. A file covers [0, ms]; real sound from from_ms.

Events (JSON lines on stdout, as ytfetch.py's): meta, stream, video, trim, net, audio_head {ms, from_ms, bytes},
audio_ready {bytes, ms, from_ms}, done, error {msg} (then exit 1). error "unsupported: ..." = this file cannot play on
the car (codec, 10-bit, size): the daemon tries the next stream instead of retrying.
"""
import argparse
import array
import json
import os
import re
import select
import shutil
import socket
import struct
import subprocess
import sys
import threading
import time
from fractions import Fraction

HDR = struct.Struct('<4sHHHHHxxI4s8x')   # MGYI header, 32 bytes (ytdec src/index.h)
REC = struct.Struct('<IQIB')             # 17 bytes: pts_ms, pos, size, key
FFMPEG = '/var/opt/kn-ffmpeg/current/bin/ffmpeg'
FFPROBE = '/var/opt/kn-ffmpeg/current/bin/ffprobe'
UA = 'Mozilla/5.0 (X11; Linux x86_64) Kino/0.1'
CA = os.environ.get('KINO_CA', '/var/opt/mgu-python/current/ssl/cacert.pem')   # mgu-python's CA bundle: ffmpeg checks https certificates with it
SR, CH, ABR = 48000, 2, '128k'           # the audio the car gets: AAC-LC 48 kHz stereo
SPF = 1024                               # AAC samples a frame
HEAD_MS = 8000           # audio.head.m4a first once this much sound past the start is in (a fast start; the next roll follows)
ROLL_LEAD_MS = 90000     # a new roll once playback is this close to the last one's end ...
ROLL_MIN_MS = 30000      # ... and it would add at least this much
KEEP_BEHIND_MS = 120000  # a roll keeps this much real sound behind playback (seeks back); before it: silence
CHUNK_SAMPLES = 256      # MP4 chunk size (stsc), samples
MAX_W, MAX_H = 1920, 1088
# FFmpeg reads at most this much to learn the streams (MKV and MP4 headers say it all; the default 5 MB costs seconds)
PROBE_OPTS = ['-probesize', '2000000', '-analyzeduration', '4000000']
TRIM_MIN = 1 << 20
MIN_FREE = 256 << 20
RAM_FLOOR = 24 << 20
MEM_FLOOR = 600 << 20
NET_TRIES = 8
FALLOC_FL_KEEP_SIZE, FALLOC_FL_PUNCH_HOLE = 1, 2

_out = sys.stdout
_out_lock = threading.Lock()


def emit(**kw):
    with _out_lock:
        try:
            _out.write(json.dumps(kw) + '\n')
            _out.flush()
        except OSError:
            os._exit(1)


# the bytes downloaded through the bridge (Kino 0.10: the app's data meter), said as {ev: bytes, n} every NET_EVERY s
# and before the end; the daemon adds them to state/usage.json (usage.js)
NET_EVERY = 10
_net = {'n': 0, 'ticking': False}
_net_lock = threading.Lock()


def net_count(n):
    with _net_lock:
        _net['n'] += n


def net_flush():
    with _net_lock:
        n, _net['n'] = _net['n'], 0
    if n:
        emit(ev='bytes', n=n)


def _net_ticker():
    while True:
        time.sleep(NET_EVERY)
        net_flush()


def net_tick():
    with _net_lock:
        if _net['ticking']:
            return
        _net['ticking'] = True
    threading.Thread(target=_net_ticker, daemon=True).start()


def fail(msg):
    net_flush()
    emit(ev='error', msg=str(msg)[-500:])
    os._exit(1)


class Unsupported(Exception):
    pass


# ---------------------------------------------------------------- network: the car's DNS and the Store's proxy
# On the car the system resolver answers no internet names (the uplink's DNS servers are in its lease file), and the
# MGU Store's proxy setting reaches this process as RT_PROXY. FFmpeg knows neither, so it talks to a small HTTP proxy
# of ours on 127.0.0.1 (-http_proxy): CONNECT for https, absolute-URI requests for http. That proxy looks names up
# through the lease's servers, or hands the connection to the Store's proxy. (From RideTube's ytfetch.py.)
LEASE = '/run/mgu-uplink/lease.json'


def _skip_name(b, i):
    while True:
        n = b[i]
        if n & 0xc0 == 0xc0:
            return i + 2
        if n == 0:
            return i + 1
        i += n + 1


def _server(srv):
    if srv.startswith('['):
        h, _, p = srv[1:].partition(']')
        return h, int(p[1:]) if p.startswith(':') else 53
    if srv.count(':') == 1:
        h, p = srv.split(':')
        return h, int(p)
    return srv, 53


def resolve_a(host, servers, timeout=3):
    qid = os.urandom(2)
    q = (qid + b'\x01\x00\x00\x01\x00\x00\x00\x00\x00\x00'
         + b''.join(bytes([len(p)]) + p for p in host.rstrip('.').encode('idna').split(b'.'))
         + b'\x00\x00\x01\x00\x01')
    err = 'no server'
    for srv in servers:
        try:
            addr = _server(srv)
        except ValueError:
            err = f'{srv}: bad server'
            continue
        so = socket.socket(socket.AF_INET6 if ':' in addr[0] else socket.AF_INET, socket.SOCK_DGRAM)
        try:
            so.settimeout(timeout)
            so.sendto(q, addr)
            r = so.recv(4096)
            while r[:2] != qid:
                r = so.recv(4096)
            if r[3] & 15:
                err = f'rcode {r[3] & 15}'
                continue
            i = _skip_name(r, 12) + 4
            ips = []
            for _ in range(struct.unpack_from('>H', r, 6)[0]):
                i = _skip_name(r, i)
                typ, cls, _ttl, ln = struct.unpack_from('>HHIH', r, i)
                i += 10
                if typ == 1 and cls == 1 and ln == 4:
                    ips.append(socket.inet_ntoa(r[i:i + 4]))
                i += ln
            if ips:
                return ips
            err = 'no A record'
        except (OSError, IndexError, struct.error) as e:
            err = str(e)
        finally:
            so.close()
    raise socket.gaierror(socket.EAI_NONAME, f'name not resolved (lease DNS: {err})')


def lease_servers(lease):
    try:
        with open(lease) as f:
            return [x for x in json.load(f).get('dns', []) if isinstance(x, str)]
    except (OSError, ValueError, AttributeError):
        return []


def _is_ip(h):
    for fam in (socket.AF_INET, socket.AF_INET6):
        try:
            socket.inet_pton(fam, h)
            return True
        except OSError:
            pass
    return False


def proxy_env(env=None):
    env = os.environ if env is None else env
    if env.get('RT_PROXY_ERROR'):
        return {'error': str(env['RT_PROXY_ERROR'])[:200]}
    raw = env.get('RT_PROXY')
    if not raw:
        return None
    try:
        p = json.loads(raw)
        if p.get('kind') not in ('http', 'socks5') or not isinstance(p.get('host'), str) or not 0 < int(p['port']) < 65536:
            raise ValueError('bad')
        return {'kind': p['kind'], 'host': p['host'], 'port': int(p['port']), 'user': str(p.get('user') or ''),
                'pass': str(p.get('pass') or ''), 'label': str(p.get('label') or p['host'])}
    except (ValueError, TypeError, KeyError, AttributeError):
        return {'error': 'proxy setting unreadable'}


def _recv_exact(so, n):
    b = b''
    while len(b) < n:
        d = so.recv(n - len(b))
        if not d:
            raise OSError('proxy closed the connection')
        b += d
    return b


def _via_proxy(p, host, port, timeout):
    if 'error' in p:
        raise OSError('proxy setting: ' + p['error'])
    so = socket.create_connection((p['host'], p['port']), timeout)
    try:
        if p['kind'] == 'socks5':
            auth = bool(p['user'] or p['pass'])
            so.sendall(b'\x05\x01\x02' if auth else b'\x05\x01\x00')
            ver, method = _recv_exact(so, 2)
            if method == 2 and auth:
                u, pw = p['user'].encode(), p['pass'].encode()
                so.sendall(bytes([1, len(u)]) + u + bytes([len(pw)]) + pw)
                if _recv_exact(so, 2)[1] != 0:
                    raise OSError('proxy refused the user name or password')
            elif ver != 5 or method != 0:
                raise OSError('proxy: SOCKS5 handshake refused')
            h = host.encode('idna')
            so.sendall(b'\x05\x01\x00' + bytes([3, len(h)]) + h + struct.pack('>H', port))
            hdr = _recv_exact(so, 4)
            if hdr[1] != 0:
                raise OSError(f'proxy refused the connection (SOCKS {hdr[1]})')
            _recv_exact(so, {1: 6, 4: 18}.get(hdr[3], 0) or (_recv_exact(so, 1)[0] + 2))
        else:
            import base64
            target = f'{host}:{port}'
            auth = ('Proxy-Authorization: Basic ' + base64.b64encode(f"{p['user']}:{p['pass']}".encode()).decode() + '\r\n'
                    if p['user'] or p['pass'] else '')
            so.sendall(f'CONNECT {target} HTTP/1.1\r\nHost: {target}\r\n{auth}\r\n'.encode())
            head = b''
            while b'\r\n\r\n' not in head and len(head) < 8192:
                head += _recv_exact(so, 1)
            if not re.match(rb'HTTP/\d\.\d\s+200', head):
                raise OSError('proxy refused the connection: ' + head.split(b'\r\n')[0].decode('latin1')[:60])
        so.settimeout(None)
        return so
    except BaseException:
        so.close()
        raise


class Bridge:
    """HTTP proxy on 127.0.0.1 for FFmpeg: the names through the lease's DNS, the Store's proxy if set."""

    def __init__(self, lease=LEASE, count=True):
        self.servers = lease_servers(lease)
        self.proxy = proxy_env()
        self.cache = {}
        self.errors = []
        self.srv = socket.socket(socket.AF_INET, socket.SOCK_STREAM)
        self.srv.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
        self.srv.bind(('127.0.0.1', 0))
        self.srv.listen(16)
        self.url = 'http://127.0.0.1:%d' % self.srv.getsockname()[1]
        threading.Thread(target=self.accept, daemon=True).start()
        if count:
            net_tick()   # (probe: one JSON line on stdout, no counts)

    def accept(self):
        while True:
            try:
                c, _ = self.srv.accept()
            except OSError:
                return
            threading.Thread(target=self.serve, args=(c,), daemon=True).start()

    def connect(self, host, port, timeout=20):
        if self.proxy is not None:
            return _via_proxy(self.proxy, host, port, timeout)
        if _is_ip(host) or host == 'localhost' or not self.servers:
            return socket.create_connection((host, port), timeout)
        if host not in self.cache:
            self.cache[host] = resolve_a(host, self.servers)
        last = None
        for ip in self.cache[host]:
            try:
                return socket.create_connection((ip, port), timeout)
            except OSError as e:
                last = e
        raise last or OSError('no address')

    def serve(self, c):
        up = None
        try:
            c.settimeout(30)
            head = b''
            while b'\r\n\r\n' not in head:
                d = c.recv(65536)
                if not d:
                    return
                head += d
                if len(head) > 65536:
                    return
            line, _, rest = head.partition(b'\r\n')
            m = re.match(rb'^(\w+) (\S+) (HTTP/1\.[01])$', line)
            if not m:
                return
            method, target, ver = m.groups()
            if method == b'CONNECT':
                host, _, port = target.decode('latin1').rpartition(':')
                host = host.strip('[]')
                try:
                    up = self.connect(host, int(port))
                except (OSError, ValueError) as e:
                    self.errors.append(f'{type(e).__name__}: {e}')
                    c.sendall(b'HTTP/1.1 502 Bad Gateway\r\nContent-Length: 0\r\n\r\n')
                    return
                c.sendall(b'HTTP/1.1 200 Connection established\r\n\r\n')
                extra = head.split(b'\r\n\r\n', 1)[1]
                if extra:
                    up.sendall(extra)
            else:
                u = re.match(rb'^http://([^/:\s]+|\[[^\]]+\])(?::(\d+))?(/\S*)?$', target)
                if not u:
                    c.sendall(b'HTTP/1.1 400 Bad Request\r\nContent-Length: 0\r\n\r\n')
                    return
                host, port = u.group(1).decode('idna').strip('[]'), int(u.group(2) or 80)
                try:
                    up = self.connect(host, port)
                except OSError as e:
                    self.errors.append(f'{type(e).__name__}: {e}')
                    c.sendall(b'HTTP/1.1 502 Bad Gateway\r\nContent-Length: 0\r\n\r\n')
                    return
                hpart, _, body = rest.partition(b'\r\n\r\n')
                hdrs = [h for h in hpart.split(b'\r\n') if h and not h.lower().startswith((b'proxy-', b'connection:'))]
                up.sendall(method + b' ' + (u.group(3) or b'/') + b' ' + ver + b'\r\n' + b''.join(h + b'\r\n' for h in hdrs)
                           + b'Connection: close\r\n\r\n' + body)
            c.settimeout(None)
            up.settimeout(None)
            self.relay(c, up)
        except OSError:
            pass
        finally:
            for so in (c, up):
                if so is not None:
                    try:
                        so.close()
                    except OSError:
                        pass

    @staticmethod
    def relay(a, b):
        socks = [a, b]
        while True:
            r, _, x = select.select(socks, [], socks, 300)
            if x or not r:
                return
            for so in r:
                d = so.recv(262144)
                if not d:
                    return
                if so is b:
                    net_count(len(d))   # from the internet (b: upstream) to FFmpeg
                (b if so is a else a).sendall(d)

    def why(self):
        return self.errors[-1] if self.errors else ''


# ---------------------------------------------------------------- probe: can the car play it?
def resolve_final(url, headers, bridge, hops=5, timeout=15):
    """The address a link ends at after its redirects (a debrid "resolve" link answers 302 to its file server): asked once
    here, so ffprobe and ffmpeg (and each reconnect) go straight there instead of resolving it again. Any trouble: the
    link as it was (FFmpeg follows redirects itself)."""
    import ssl
    import urllib.parse
    at = url
    try:
        for _ in range(hops):
            u = urllib.parse.urlsplit(at)
            if u.scheme not in ('http', 'https') or not u.hostname:
                return at
            port = u.port or (443 if u.scheme == 'https' else 80)
            so = bridge.connect(u.hostname, port, timeout)
            try:
                so.settimeout(timeout)
                if u.scheme == 'https':
                    if os.path.isfile(CA):
                        ctx = ssl.create_default_context(cafile=CA)
                    else:   # as FFmpeg without the car's CA bundle (tests)
                        ctx = ssl.create_default_context()
                        ctx.check_hostname = False
                        ctx.verify_mode = ssl.CERT_NONE
                    so = ctx.wrap_socket(so, server_hostname=u.hostname)
                path = (u.path or '/') + ('?' + u.query if u.query else '')
                extra = ''.join(f'{k}: {v}\r\n' for k, v in (headers or {}).items()
                                if re.match(r'^[A-Za-z0-9-]{1,64}$', str(k)) and '\r' not in str(v) and '\n' not in str(v))
                so.sendall(f'GET {path} HTTP/1.1\r\nHost: {u.netloc}\r\nUser-Agent: {UA}\r\nRange: bytes=0-0\r\n'
                           f'{extra}Connection: close\r\n\r\n'.encode())
                head = b''
                while b'\r\n\r\n' not in head and len(head) < 65536:
                    d = so.recv(4096)
                    if not d:
                        break
                    head += d
            finally:
                so.close()
            m = re.match(rb'HTTP/1\.[01] (\d{3})', head)
            if not m:
                return url
            code = int(m.group(1))
            if code in (301, 302, 303, 307, 308):
                loc = re.search(rb'\r\nlocation:\s*(\S+)', head, re.I)
                if not loc:
                    return url
                at = urllib.parse.urljoin(at, loc.group(1).decode('latin1'))
                continue
            return at if code in (200, 206) else url
    except (OSError, ValueError):
        return url
    return url


def via(bridge):
    return ['-http_proxy', bridge.url] if bridge is not None else []


def tls_opts():
    return ['-tls_verify', '1', '-ca_file', CA] if os.path.isfile(CA) else []


def ff_headers(headers):
    h = ''.join(f'{k}: {v}\r\n' for k, v in (headers or {}).items()
                if re.match(r'^[A-Za-z0-9-]{1,64}$', str(k)) and '\r' not in str(v) and '\n' not in str(v))
    return ['-headers', h] if h else []


def probe(ffprobe, url, headers, timeout=45, bridge=None):
    cmd = [ffprobe, '-v', 'error', '-print_format', 'json', '-show_format', '-show_streams', '-show_chapters',
           '-user_agent', UA, '-rw_timeout', '20000000'] + PROBE_OPTS + tls_opts() + via(bridge) + ff_headers(headers) + [url]
    try:
        r = subprocess.run(cmd, stdin=subprocess.DEVNULL, stdout=subprocess.PIPE, stderr=subprocess.PIPE, timeout=timeout)
    except subprocess.TimeoutExpired:
        raise OSError('probe timed out')
    if r.returncode != 0:
        msg = '; '.join(redact(r.stderr.decode('utf8', 'replace').strip().splitlines()[-2:] or ['ffprobe failed'], url))
        if bridge is not None and bridge.why():
            msg += ' (' + bridge.why()[-160:] + ')'
        if re.search(r'40[134]|410|Invalid data|not found', msg):
            raise Unsupported('the file did not open: ' + msg)
        raise OSError('probe: ' + msg)
    return json.loads(r.stdout.decode('utf8'))


# ISO 639-2 (MKV/MP4 track tags: eng, fre/fra, dut/nld, ger/deu...) -> 639-1 (the app's)
ISO2 = {'eng': 'en', 'fre': 'fr', 'fra': 'fr', 'dut': 'nl', 'nld': 'nl', 'ger': 'de', 'deu': 'de', 'spa': 'es', 'ita': 'it',
        'por': 'pt', 'pol': 'pl', 'rus': 'ru', 'jpn': 'ja', 'kor': 'ko', 'chi': 'zh', 'zho': 'zh', 'tur': 'tr', 'swe': 'sv',
        'dan': 'da', 'nor': 'no', 'nob': 'no', 'fin': 'fi', 'cze': 'cs', 'ces': 'cs', 'hun': 'hu', 'gre': 'el', 'ell': 'el',
        'heb': 'he', 'ara': 'ar', 'hin': 'hi', 'ukr': 'uk', 'rum': 'ro', 'ron': 'ro', 'bul': 'bg', 'hrv': 'hr', 'srp': 'sr',
        'slo': 'sk', 'slk': 'sk', 'slv': 'sl', 'tha': 'th', 'vie': 'vi', 'ind': 'id', 'tam': 'ta', 'tel': 'te', 'cat': 'ca'}


def track_lang(s):
    """a stream's language tag as 639-1, or '' (und / none)"""
    t = str((s.get('tags') or {}).get('language', '')).lower().strip()
    if len(t) == 2:
        return t
    return ISO2.get(t[:3], '')


def pick(info, lang=None):
    """(video stream, audio stream, reasons) or raises Unsupported: H.264 8-bit 4:2:0 up to 1080p, and some audio."""
    vs = [s for s in info.get('streams', []) if s.get('codec_type') == 'video'
          and not (s.get('disposition') or {}).get('attached_pic')]
    aus = [s for s in info.get('streams', []) if s.get('codec_type') == 'audio']
    if not vs:
        raise Unsupported('no video')
    v = vs[0]
    if v.get('codec_name') != 'h264':
        raise Unsupported(f"video codec {v.get('codec_name')} (the car decodes H.264 only)")
    if v.get('pix_fmt') not in ('yuv420p', 'yuvj420p') or 'High 10' in str(v.get('profile', '')):
        raise Unsupported(f"video format {v.get('pix_fmt')} {v.get('profile', '')} (8-bit 4:2:0 only)")
    if int(v.get('width') or 0) > MAX_W or int(v.get('height') or 0) > MAX_H:
        raise Unsupported(f"video {v.get('width')}x{v.get('height')} (1080p at most)")
    if not aus:
        raise Unsupported('no audio')

    a = None
    if lang and lang != 'orig':   # orig: the file's default track (the film's own sound, as its maker set it)
        a = next((s for s in aus if track_lang(s) == lang[:2].lower()), None)
    if a is None:
        a = next((s for s in aus if (s.get('disposition') or {}).get('default')), aus[0])
    return v, a


def fps_of(v):
    for k in ('avg_frame_rate', 'r_frame_rate'):
        try:
            f = Fraction(v.get(k) or '0/1')
            if 5 < f < 121:
                return f.limit_denominator(1001)
        except (ValueError, ZeroDivisionError):
            pass
    return Fraction(24000, 1001)


def redact(lines, url):
    host = re.sub(r'^\w+://([^/]+).*$', r'\1', url or '')
    out = []
    for ln in lines:
        if url:
            ln = ln.replace(url, '<url>')
        ln = re.sub(r'https?://\S+', '<url>', ln)
        if host:
            ln = ln.replace(host, '<host>')
        out.append(ln)
    return out


# ---------------------------------------------------------------- window, punch (from ytfetch.py)
def punch_fn():
    try:
        import ctypes
        libc = ctypes.CDLL(None, use_errno=True)
        f = libc.fallocate
        f.argtypes = [ctypes.c_int, ctypes.c_int, ctypes.c_int64, ctypes.c_int64]
        f.restype = ctypes.c_int
    except (ImportError, OSError, AttributeError):
        return None

    def punch(fd, off, n):
        if f(fd, FALLOC_FL_PUNCH_HOLE | FALLOC_FL_KEEP_SIZE, off, n) != 0:
            e = ctypes.get_errno()
            raise OSError(e, os.strerror(e))
    return punch


def can_punch(d, punch):
    if punch is None:
        return False
    p = os.path.join(d, '.punch')
    try:
        fd = os.open(p, os.O_RDWR | os.O_CREAT | os.O_TRUNC, 0o600)
        try:
            os.write(fd, b'\1' * (256 << 10))
            os.fsync(fd)
            before = os.fstat(fd).st_blocks
            punch(fd, 0, 128 << 10)
            return os.fstat(fd).st_blocks < before
        finally:
            os.close(fd)
            os.remove(p)
    except OSError:
        return False


def fs_free(d):
    try:
        st = os.statvfs(d)
        return st.f_bavail * st.f_frsize
    except OSError:
        return 0


def mem_ok():
    try:
        with open('/proc/meminfo') as f:
            for ln in f:
                if ln.startswith('MemAvailable:'):
                    return int(ln.split()[1]) * 1024 >= MEM_FLOOR
    except (OSError, ValueError):
        pass
    return True


class Window:
    """playback position ("pos <ms>" lines on stdin) against what is fetched, both ms"""

    def __init__(self, ahead_ms, behind_ms, play=0):
        self.ahead, self.behind = ahead_ms, behind_ms
        self.play, self.fetched = play, play
        self.gone = False
        self.waited = 0.0
        self.cv = threading.Condition()

    def listen(self, f):
        def run():
            try:
                for line in f:
                    p = line.split()
                    if len(p) == 2 and p[0] == 'pos' and p[1].isdigit():
                        with self.cv:
                            self.play = int(p[1])
                            self.cv.notify_all()
            except (OSError, ValueError):
                pass
            with self.cv:
                self.gone = True
                self.cv.notify_all()
        threading.Thread(target=run, daemon=True).start()

    def full(self, free_ok):
        return self.fetched - self.play > self.ahead or not free_ok()

    def wait_room(self, free_ok, tick=None):
        t0 = time.monotonic()
        with self.cv:
            while not self.gone and self.full(free_ok):
                if tick:
                    tick()
                self.cv.wait(1.0)
        self.waited += time.monotonic() - t0
        if self.gone:
            raise OSError('the daemon closed the position feed')


class Trimmer:
    """punches video.h264 up to the last keyframe window.behind before playback"""

    def __init__(self, window, punch):
        self.window, self.punch = window, punch
        self.keys, self.done, self.fd = [], 0, None

    def key(self, ms, pos):
        self.keys.append((ms, pos))

    def poll(self):
        if self.fd is not None and self.punch:
            self.after_write(self.fd)

    def after_write(self, fd):
        self.fd = fd
        if not self.punch:
            return
        cut = self.window.play - self.window.behind
        i = 0
        while i + 1 < len(self.keys) and self.keys[i + 1][0] <= cut:
            i += 1
        if not self.keys or self.keys[i][0] > cut or self.keys[i][1] - self.done < TRIM_MIN:
            return
        ms, pos = self.keys[i]
        self.punch(fd, self.done, pos - self.done)
        self.done, self.keys = pos, self.keys[i:]
        emit(ev='trim', ms=ms, bytes=pos)


# ---------------------------------------------------------------- MP4 writing (from ytfetch.py)
def box(t, *parts):
    body = b''.join(parts)
    return struct.pack('>I4s', 8 + len(body), t) + body


def full(t, flags, *parts):
    return box(t, struct.pack('>I', flags), *parts)


MATRIX = struct.pack('>9I', 0x10000, 0, 0, 0, 0x10000, 0, 0, 0, 0x40000000)


def tags_udta(title=None, artist=None):
    def text(t, s):
        return box(t, box(b'data', struct.pack('>II', 1, 0), s.encode('utf8')[:255]))
    items = (text(b'\xa9nam', title) if title else b'') + (text(b'\xa9ART', artist) if artist else b'')
    if not items:
        return b''
    return box(b'udta', full(b'meta', 0, full(b'hdlr', 0, b'\0' * 4, b'mdirappl', b'\0' * 9), box(b'ilst', items)))


def desc(tag, body):
    n = len(body)
    return bytes([tag, 0x80 | (n >> 21 & 0x7f), 0x80 | (n >> 14 & 0x7f), 0x80 | (n >> 7 & 0x7f), n & 0x7f]) + body


def mp4a_stsd(asc, sr, ch):
    esd = desc(0x03, struct.pack('>HB', 1, 0) +
               desc(0x04, struct.pack('>BBBHII', 0x40, 0x15, 0, 0, 0, 0) + desc(0x05, asc)) + desc(0x06, b'\x02'))
    entry = box(b'mp4a', b'\0' * 6, struct.pack('>H', 1), b'\0' * 8, struct.pack('>HHHH', ch, 16, 0, 0),
                struct.pack('>I', sr << 16), full(b'esds', 0, esd))
    return full(b'stsd', 0, struct.pack('>I', 1), entry)


def flat_moov(ts, stsd, n, dur, chunks, offsets, sizes, udta=b''):
    """moov of one audio track: n samples of `dur` each, in chunks [(count)], at offsets"""
    stsc = []
    for i, k in enumerate(chunks):
        if not stsc or stsc[-1][1] != k:
            stsc.append((i + 1, k))
    total = n * dur
    stbl = box(b'stbl', stsd,
               full(b'stts', 0, struct.pack('>III', 1, n, dur)),
               full(b'stsc', 0, struct.pack('>I', len(stsc)), *(struct.pack('>III', c, k, 1) for c, k in stsc)),
               full(b'stsz', 0, struct.pack('>II', 0, n), sizes),
               full(b'stco', 0, struct.pack('>I', len(offsets)), struct.pack(f'>{len(offsets)}I', *offsets)))
    minf = box(b'minf', full(b'smhd', 0, b'\0' * 4),
               box(b'dinf', full(b'dref', 0, struct.pack('>I', 1), full(b'url ', 1))), stbl)
    mdia = box(b'mdia', full(b'mdhd', 0, struct.pack('>IIIIHH', 0, 0, ts, total, 0x55c4, 0)),
               full(b'hdlr', 0, b'\0' * 4, b'soun', b'\0' * 12, b'SoundHandler\0'), minf)
    tkhd = full(b'tkhd', 3, struct.pack('>IIIII', 0, 0, 1, 0, total), b'\0' * 8,
                struct.pack('>HHHH', 0, 0, 0x0100, 0), MATRIX, b'\0' * 8)
    mvhd = full(b'mvhd', 0, struct.pack('>IIIIIH', 0, 0, ts, total, 0x10000, 0x0100), b'\0' * 10,
                MATRIX, b'\0' * 24, struct.pack('>I', 2))
    return box(b'moov', mvhd, box(b'trak', tkhd, mdia), udta)


# ---------------------------------------------------------------- audio: raw AAC frames -> rolling MP4 files
def silent_frame(ffmpeg, cache):
    """one raw AAC-LC frame of silence at SR/CH/ABR from this ffmpeg (kept in cache)"""
    p = os.path.join(cache, f'silence-{SR}-{CH}-{ABR}.aac')
    try:
        with open(p, 'rb') as f:
            b = f.read()
        if 2 <= len(b) <= 64:
            return b
    except OSError:
        pass
    r = subprocess.run([ffmpeg, '-v', 'error', '-nostdin', '-f', 'lavfi', '-i', f'anullsrc=r={SR}:cl=stereo', '-t', '2',
                        '-c:a', 'aac', '-b:a', ABR, '-f', 'adts', '-'], stdout=subprocess.PIPE, stderr=subprocess.PIPE,
                       timeout=30)
    frames = [f for f, _ in adts_frames(r.stdout)]
    if len(frames) < 20:
        raise OSError('ffmpeg made no silent AAC')
    b = frames[len(frames) // 2]
    try:
        os.makedirs(cache, exist_ok=True)
        with open(p + '.tmp', 'wb') as f:
            f.write(b)
        os.replace(p + '.tmp', p)
    except OSError:
        pass
    return b


def adts_frames(b):
    """[(raw frame, (profile, sr index, channels))] from ADTS bytes (whole frames only)"""
    out, i = [], 0
    while i + 7 <= len(b):
        if b[i] != 0xff or (b[i + 1] & 0xf6) != 0xf0:
            i += 1
            continue
        n = ((b[i + 3] & 3) << 11) | (b[i + 4] << 3) | (b[i + 5] >> 5)
        hl = 7 if b[i + 1] & 1 else 9
        if n < hl or i + n > len(b):
            break
        cfg = ((b[i + 2] >> 6) & 3, (b[i + 2] >> 2) & 15, ((b[i + 2] & 1) << 2) | (b[i + 3] >> 6))
        out.append((bytes(b[i + hl:i + n]), cfg))
        i += n
    return out


class AudioRoll:
    """the audio fetched so far (audio.raw + sizes) and the MP4 files made from it"""

    def __init__(self, d, silence, title):
        self.d, self.silence, self.title = d, silence, title
        self.raw = open(os.path.join(d, 'audio.raw'), 'wb+')
        self.sizes = array.array('I')
        self.offs = array.array('Q')
        self.pos = 0
        self.start_ms = None      # pts of the first frame
        self.asc = None
        self.head_ms = 0          # the last roll's end
        self.rolls = 0

    def end_ms(self):
        return 0 if self.start_ms is None else self.start_ms + len(self.sizes) * SPF * 1000 // SR

    def add(self, pts_ms, frames):
        for raw, cfg in frames:
            if self.asc is None:
                prof, sri, ch = cfg
                self.asc = struct.pack('>H', ((prof + 1) << 11) | (sri << 7) | (ch << 3))
                self.start_ms = pts_ms
            elif pts_ms is not None and pts_ms + 5 < self.end_ms():
                pts_ms += SPF * 1000 / SR   # a restarted ffmpeg's overlap: already have it
                continue
            self.raw.write(raw)
            self.offs.append(self.pos)
            self.sizes.append(len(raw))
            self.pos += len(raw)
            if pts_ms is not None:
                pts_ms += SPF * 1000 / SR

    def write(self, name, play_ms, final=False):
        """<dir>/<name>: silence up to from_ms, then the real frames to the end; returns (bytes, ms, from_ms)"""
        self.raw.flush()
        keep_from = max(self.start_ms, play_ms - KEEP_BEHIND_MS)
        first = max(0, min(len(self.sizes) - 1, (keep_from - self.start_ms) * SR // (SPF * 1000)))
        from_ms = self.start_ms + first * SPF * 1000 // SR
        n_sil = from_ms * SR // (SPF * 1000)
        n_real = len(self.sizes) - first
        n = n_sil + n_real
        sizes = array.array('I', [len(self.silence)]) * n_sil + self.sizes[first:]
        if sys.byteorder == 'little':
            sizes.byteswap()
        chunks = [CHUNK_SAMPLES] * (n // CHUNK_SAMPLES) + ([n % CHUNK_SAMPLES] if n % CHUNK_SAMPLES else [])
        stsd = mp4a_stsd(self.asc, SR, CH)
        udta = tags_udta(self.title, 'Kino')
        ftyp = box(b'ftyp', b'M4A ', struct.pack('>I', 0x200), b'M4A isomiso2')
        head = len(ftyp) + len(flat_moov(SR, stsd, n, SPF, chunks, [0] * len(chunks), sizes.tobytes(), udta)) + 8
        lens = [len(self.silence)] * n_sil
        offsets, o, i = [], head, 0
        for k in chunks:
            offsets.append(o)
            j = i + k
            if j <= n_sil:
                o += k * len(self.silence)
            elif i >= n_sil:
                a, b = first + i - n_sil, first + j - n_sil
                o += self.offs[b - 1] + self.sizes[b - 1] - self.offs[a]
            else:
                b = first + j - n_sil
                o += (n_sil - i) * len(self.silence) + self.offs[b - 1] + self.sizes[b - 1] - self.offs[first]
            i = j
        del lens
        mdat_len = o - head
        moov = flat_moov(SR, stsd, n, SPF, chunks, offsets, sizes.tobytes(), udta)
        tmp = os.path.join(self.d, name + '.tmp')
        with open(tmp, 'wb') as g:
            g.write(ftyp + moov + struct.pack('>I4s', mdat_len + 8, b'mdat'))
            left = n_sil
            blk = self.silence * 4096
            while left > 0:
                k = min(left, 4096)
                g.write(blk if k == 4096 else self.silence * k)
                left -= k
            a = self.offs[first]
            self.raw.seek(a)
            left = self.pos - a
            while left > 0:
                b = self.raw.read(min(left, 1 << 20))
                if not b:
                    raise OSError('audio.raw short')
                g.write(b)
                left -= len(b)
            self.raw.seek(0, 2)
        os.chmod(tmp, 0o644)   # the car's media engine (its own uid) opens it
        os.replace(tmp, os.path.join(self.d, name))
        self.head_ms = self.end_ms()
        self.rolls += 1
        return os.path.getsize(os.path.join(self.d, name)), self.head_ms, from_ms


# ---------------------------------------------------------------- live sound: one file that is filled while it plays
# Live TV has no end and nothing ahead to fetch, so rolls (AudioRoll) would come every 20 s or so. Another way: one file
# that says from the start how long it is, its sound filled in a little ahead of playback; the rest is a hole (it takes no
# storage). Seen on the car (iDrive 7, 25 Dec 2026): BMW's player takes such a file and does not stall, but it reads about
# 7 MB ahead - 148 s of AAC in 1024-byte slots - and what it read before it was filled plays as silence. So the bytes a
# second must go up: bigger slots (LiveAac), or PCM (LivePcm). `livetest` measures which of them the player takes.
# Files stay under 2 GB: no 64-bit offsets.
class LiveAac:
    """MP4: every AAC frame in a slot of `slot` bytes, so the whole index is known before any sound is"""
    def __init__(self, path, asc, silence, minutes, slot):
        self.slot, self.silence, self.n, self.path = slot, silence, 0, path      # n: frames written
        self.total = minutes * 60 * SR // SPF
        self.bps, self.total_ms = slot * SR / SPF, self.total * SPF * 1000 // SR
        if self.total * slot >= 2000000000:
            raise ValueError('the live file would be too big')
        stsd = mp4a_stsd(asc, SR, CH)
        k, r = divmod(self.total, CHUNK_SAMPLES)
        chunks = [CHUNK_SAMPLES] * k + ([r] if r else [])
        udta = tags_udta('Kino live sound test', 'Kino')
        ftyp = box(b'ftyp', b'M4A ', struct.pack('>I', 0x200), b'M4A isomiso2')

        def moov(offs):   # (stsz with one size for all: no table)
            m = flat_moov(SR, stsd, self.total, SPF, chunks, offs, b'', udta)
            a = struct.pack('>I4sIII', 20, b'stsz', 0, 0, self.total)
            if m.count(a) != 1:
                raise ValueError('stsz')
            return m.replace(a, struct.pack('>I4sIII', 20, b'stsz', 0, slot, self.total))
        self.head = len(ftyp) + len(moov([0] * len(chunks))) + 8
        self.fd = live_open(path, ftyp + moov([self.head + i * CHUNK_SAMPLES * slot for i in range(len(chunks))])
                            + struct.pack('>I4s', self.total * slot + 8, b'mdat'), self.total * slot)

    def ms(self):
        return self.n * SPF * 1000 // SR

    def add(self, raw):
        if self.n >= self.total:
            raise OSError('the live file is full')
        # (a frame over the slot, never seen at this bitrate: 21 ms of silence rather than a broken file)
        os.pwrite(self.fd, raw if len(raw) <= self.slot else self.silence, self.head + self.n * self.slot)
        self.n += 1


class LivePcm:
    """WAV: stereo PCM"""
    def __init__(self, path, minutes, sr, bits):
        self.n, self.path = 0, path      # n: bytes written
        self.bps, self.total_ms = sr * 2 * bits // 8, minutes * 60000
        size = self.bps * minutes * 60
        if size >= 2000000000:
            raise ValueError('the live file would be too big')
        self.head, self.size = 44, size
        self.fd = live_open(path, b'RIFF' + struct.pack('<I', 36 + size) + b'WAVEfmt '
                            + struct.pack('<IHHIIHH', 16, 1, 2, sr, self.bps, 2 * bits // 8, bits) + b'data' + struct.pack('<I', size), size)

    def ms(self):
        return self.n * 1000 // self.bps

    def add(self, raw):
        if self.n + len(raw) > self.size:
            raise OSError('the live file is full')
        os.pwrite(self.fd, raw, self.head + self.n)
        self.n += len(raw)


def live_open(path, head, size):
    fd = os.open(path, os.O_RDWR | os.O_CREAT | os.O_TRUNC, 0o644)
    os.fchmod(fd, 0o644)   # the car's media engine (its own uid) opens it
    os.write(fd, head)
    os.ftruncate(fd, len(head) + size)
    return fd


# the test's files: (what it is, slot or None, sample rate, bits, minutes: each its own, so the player's times tell them
# apart; a final's file is a minute shorter). A probe plays 12 s all filled beforehand: does the player take it, how far
# ahead does it read. A final plays 45 s, filled only as far ahead as the daemon says.
LIVETEST = (('AAC, 4 kB frames', 4096, SR, 0, 170), ('AAC, 8 kB frames', 8192, SR, 0, 84), ('AAC, 16 kB frames', 16384, SR, 0, 42),
            ('AAC, 32 kB frames', 32768, SR, 0, 21), ('WAV 48 kHz 16 bit', None, SR, 16, 165), ('WAV 96 kHz 24 bit', None, 96000, 24, 56))
LIVETEST_PROBE_S, LIVETEST_FINAL_S = 12, 45


def livetest_pcm(sr, hz, beeps, secs):
    """`secs` seconds of a soft tone, a list of 1 s blocks (s16le mono). beeps: that many at the start; 0: one a second"""
    import math

    def second(at):   # (whole cycles in 1 s: the blocks join without a click)
        out = array.array('h')
        n = sr * 7 // 100
        starts = [int((0.1 + 0.4 * b) * sr) - at * sr for b in range(beeps)] if beeps else [sr // 10]
        starts = [x for x in starts if -n < x < sr]
        for i in range(sr):
            x = 0.10 * math.sin(2 * math.pi * hz * i / sr)
            for st in starts:
                j = i - st
                if 0 <= j < n:
                    x += 0.2 * math.sin(math.pi * j / n) * math.sin(2 * math.pi * 1000 * j / sr)
            out.append(int(x * 32767))
        if sys.byteorder == 'big':
            out.byteswap()
        return out.tobytes()
    if not beeps:
        return [second(0)] * secs
    first = [second(k) for k in range(1 + int(0.4 * beeps + 0.2))]
    return (first + [second(99)] * secs)[:secs]


def livetest_item(a, k, final):
    """the k-th file of LIVETEST: (its writer, its sound as pieces in order)"""
    name, slot, sr, bits, minutes = LIVETEST[k]
    path = os.path.join(a.dir, f'live{"f" if final else "p"}{k + 1}.' + ('m4a' if slot else 'wav'))
    secs = LIVETEST_FINAL_S + 60 if final else LIVETEST_PROBE_S + 3
    blocks = livetest_pcm(sr, (440, 330)[bits > 0] if final else 220 + 40 * k, 0 if final else k + 1, secs)
    minutes -= final
    if not slot:
        def wide(b):   # mono s16 -> stereo, 16 or 24 bit
            m = array.array('H', b)
            st = array.array('H', bytes(len(b) * 2))
            st[0::2] = st[1::2] = m
            st = st.tobytes()
            if bits == 16:
                return st
            o = bytearray(len(st) // 2 * 3)
            o[1::3], o[2::3] = st[0::2], st[1::2]
            return bytes(o)
        done = {}
        live, step = LivePcm(path, minutes, sr, bits), sr * 2 * bits // 8 // 25
        out = []
        for b in blocks:
            if id(b) not in done:
                done[id(b)] = wide(b)
            w = done[id(b)]
            out += [(w, i, step) for i in range(0, len(w), step)]   # 40 ms pieces
        return live, out
    pcm = b''.join(blocks)
    wav = (b'RIFF' + struct.pack('<I', 36 + len(pcm)) + b'WAVEfmt ' + struct.pack('<IHHIIHH', 16, 1, 1, SR, SR * 2, 2, 16)
           + b'data' + struct.pack('<I', len(pcm)) + pcm)
    r = subprocess.run([a.ffmpeg, '-v', 'error', '-f', 'wav', '-i', 'pipe:0', '-c:a', 'aac', '-b:a', ABR, '-ac', str(CH),
                        '-ar', str(SR), '-f', 'adts', '-'], input=wav, stdout=subprocess.PIPE, stderr=subprocess.PIPE, timeout=60)
    frames = adts_frames(r.stdout)
    if len(frames) * SPF < SR * secs:
        raise OSError('ffmpeg made no test sound: ' + r.stderr.decode('utf8', 'replace')[-200:])
    prof, sri, ch = frames[0][1]
    live = LiveAac(path, struct.pack('>H', ((prof + 1) << 11) | (sri << 7) | (ch << 3)), silent_frame(a.ffmpeg, a.cache_dir or a.dir), minutes, slot)
    return live, [(f, 0, len(f)) for f, _ in frames]


def livetest(a):
    """told on stdin: "probe k", "final k <ms ahead>" (makes that file, the one before goes), "pos <ms>" (its clock)"""
    emit(ev='live_tests', names=[x[0] for x in LIVETEST])
    live = parts = None
    lead = 0

    def fill(play):
        while parts and live.ms() < play + lead:
            b, i, n = parts.pop()
            live.add(b[i:i + n])
    try:
        for line in sys.stdin:
            p = line.split()
            if p[0:1] == ['pos'] and live:
                n = live.n
                fill(int(p[1]))
                if live.n != n:
                    emit(ev='live', ms=live.ms())
            elif p[0:1] in (['probe'], ['final']):
                final, k = p[0] == 'final', int(p[1])
                if live:
                    os.close(live.fd)
                    os.unlink(live.path)
                    live = None
                live, parts = livetest_item(a, k, final)
                parts.reverse()
                lead = int(p[2]) if final else 3600000
                fill(0)
                emit(ev='live_file', k=k, final=final, name=os.path.basename(live.path), head=live.head, bps=live.bps, ms=live.ms(),
                     total_ms=live.total_ms, test_ms=1000 * (LIVETEST_FINAL_S if final else LIVETEST_PROBE_S))
    except (OSError, ValueError, IndexError, subprocess.SubprocessError) as e:
        fail(f'livetest: {e}')
    emit(ev='done')
    return 0


# ---------------------------------------------------------------- MPEG-TS demux
class PES:
    __slots__ = ('buf', 'rai')

    def __init__(self):
        self.buf, self.rai = bytearray(), False


def _ts33(p):
    t = ((p[0] >> 1) & 7) << 30 | p[1] << 22 | (p[2] >> 1) << 15 | p[3] << 7 | p[4] >> 1
    return t - (1 << 33) if t >= 1 << 32 else t   # -copyts keeps the encoder's priming below 0: it wraps in 33 bits


def pes_pts(b):
    """(pts, dts) in 90 kHz (None if absent; dts = pts when the PES has none), payload offset"""
    if len(b) < 9 or b[0] != 0 or b[1] != 0 or b[2] != 1:
        return None, None, None
    flags, hl = b[7], b[8]
    pts = dts = None
    if flags & 0x80 and len(b) >= 14:
        pts = dts = _ts33(b[9:14])
        if flags & 0x40 and len(b) >= 19:
            dts = _ts33(b[14:19])
    return pts, dts, 9 + hl


def nal_types(b):
    t, i, n = set(), 0, len(b)
    while True:
        i = b.find(b'\x00\x00\x01', i)
        if i < 0 or i + 3 >= n:
            return t
        t.add(b[i + 3] & 0x1f)
        i += 3


class TSDemux:
    def __init__(self, on_video, on_audio):
        self.on_video, self.on_audio = on_video, on_audio
        self.pmt = None
        self.vpid = self.apid = None
        self.pes = {}
        self.rest = b''

    def feed(self, data):
        data = self.rest + data
        n = len(data) // 188 * 188
        self.rest = data[n:]
        mv = memoryview(data)
        for i in range(0, n, 188):
            self.packet(mv[i:i + 188])

    def flush(self):
        for pid in list(self.pes):
            self.done(pid)

    def packet(self, p):
        if p[0] != 0x47:
            raise ValueError('ts: lost sync')
        pusi = p[1] & 0x40
        pid = ((p[1] & 0x1f) << 8) | p[2]
        afc = (p[3] >> 4) & 3
        i, rai = 4, False
        if afc & 2:
            al = p[4]
            if al and p[5] & 0x40:
                rai = True
            i = 5 + al
        if not afc & 1 or i >= 188:
            return
        pay = p[i:]
        if pid == 0:
            if pusi:
                t = bytes(pay[1 + pay[0]:])
                # PAT: the first program's PMT pid
                if len(t) >= 12:
                    self.pmt = ((t[10] & 0x1f) << 8) | t[11]
            return
        if pid == self.pmt:
            if pusi:
                self.parse_pmt(bytes(pay[1 + pay[0]:]))
            return
        if pid not in (self.vpid, self.apid):
            return
        if pusi:
            self.done(pid)
            st = self.pes[pid] = PES()
            st.rai = rai
        st = self.pes.get(pid)
        if st is not None:
            st.buf += pay

    def parse_pmt(self, t):
        if len(t) < 12:
            return
        sl = ((t[1] & 0x0f) << 8) | t[2]
        pil = ((t[10] & 0x0f) << 8) | t[11]
        i, end = 12 + pil, 3 + sl - 4
        while i + 5 <= end:
            st, pid, il = t[i], ((t[i + 1] & 0x1f) << 8) | t[i + 2], ((t[i + 3] & 0x0f) << 8) | t[i + 4]
            if st == 0x1b and self.vpid is None:
                self.vpid = pid
            elif st == 0x0f and self.apid is None:
                self.apid = pid
            i += 5 + il

    def done(self, pid):
        st = self.pes.pop(pid, None)
        if st is None or not st.buf:
            return
        pts, dts, at = pes_pts(st.buf)
        if at is None:
            return
        body = bytes(st.buf[at:])
        if pid == self.vpid:
            self.on_video(pts, dts, body, st.rai)
        else:
            self.on_audio(pts, body)


# ---------------------------------------------------------------- fetch
# Kino's Sound setting (kn-kino-d passes --sound): steady evens the level out (loud scenes held, quiet speech brought
# up - for a car); dialogue adds a presence lift where voices are. Cheap filters with no lookahead (the sound file is
# written as it plays). kn-ffmpeg 6.1.3 has them; an older one does not, then the sound goes as it is (have_filters).
SOUND_AF = {
    'steady': 'acompressor=threshold=0.06:ratio=4:attack=15:release=300:makeup=3,alimiter=limit=0.95',
    'dialogue': 'highpass=f=90,equalizer=f=2200:t=o:w=1.4:g=5,acompressor=threshold=0.06:ratio=4:attack=15:release=300:makeup=3,alimiter=limit=0.95',
}
_FILTERS = {}


def have_filters(ffmpeg, names=('acompressor', 'alimiter', 'equalizer', 'highpass')):
    if ffmpeg not in _FILTERS:
        try:
            out = subprocess.run([ffmpeg, '-hide_banner', '-filters'], stdout=subprocess.PIPE, stderr=subprocess.DEVNULL, timeout=10).stdout.decode('utf-8', 'replace')
            _FILTERS[ffmpeg] = set(w for line in out.splitlines() for w in line.split()[1:2])
        except Exception:
            _FILTERS[ffmpeg] = set()
    return all(n in _FILTERS[ffmpeg] for n in names)


def sound_af(ffmpeg, sound):
    af = SOUND_AF.get(sound or '')
    return af if af and have_filters(ffmpeg) else None


# ---------------------------------------------------------------- Skip intro: the sound's fingerprint (Kino 0.11)
# A play from the start also measures the loudness of FP_BANDS frequency bands every 0.1 s of its first FP_SECS (a
# branch of the same FFmpeg: nothing more is downloaded): FFmpeg's astats per band, printed by ametadata to
# fp<band>.txt; a thread turns them into fp.bin (one byte per band and frame: -dB, 0..120) every FP_EVERY s and says
# {ev: fp, n: frames}. The daemon compares it with earlier episodes of the series (intro.js).
FP_SECS = 360
FP_RATE = 8000
FP_FRAME = 800          # samples: 0.1 s
FP_BANDS = (125, 250, 500, 1000, 2000, 3200)
FP_EVERY = 5
FP_FILTERS = ('asplit', 'bandpass', 'astats', 'ametadata', 'amerge', 'asetpts')   # (kn-ffmpeg 6.1.4; an older one: no fingerprint, the play goes on)


def fp_graph(aidx, d):
    labels = ''.join(f'[f{i}]' for i in range(len(FP_BANDS)))
    g = [f'[0:{aidx}]asetpts=PTS-STARTPTS,atrim=end={FP_SECS},aresample={FP_RATE},aformat=sample_fmts=fltp:channel_layouts=mono,asplit={len(FP_BANDS)}{labels}']
    for i, f in enumerate(FP_BANDS):
        w = 0.5 if f * 1.5 > FP_RATE / 2 else 1
        g.append(f'[f{i}]bandpass=f={f}:width_type=o:width={w},asetnsamples=n={FP_FRAME}:p=0,'
                 f'astats=metadata=1:reset=1:measure_perchannel=none:measure_overall=RMS_level,'
                 f'ametadata=mode=print:key=lavfi.astats.Overall.RMS_level:file={os.path.join(d, "fp%d.txt" % i)}[o{i}]')
    g.append(''.join(f'[o{i}]' for i in range(len(FP_BANDS))) + f'amerge=inputs={len(FP_BANDS)}[fp]')   # (FFmpeg 6.1 needs an output: a null one)
    return ';'.join(g)


def fp_read(d):
    """the frames measured so far: a list of FP_BANDS-tuples of -dB (0..120), as many as every band has"""
    cols = []
    for i in range(len(FP_BANDS)):
        vals = []
        try:
            with open(os.path.join(d, 'fp%d.txt' % i)) as f:
                for line in f:
                    if line.startswith('lavfi.astats.Overall.RMS_level='):
                        v = line.split('=', 1)[1].strip()
                        try:
                            x = float(v)
                        except ValueError:
                            x = -120.0
                        vals.append(max(0, min(120, int(round(-x))) if x == x and x != float('-inf') else 120))
        except OSError:
            pass
        cols.append(vals)
    n = min(len(c) for c in cols) if cols else 0
    return [tuple(c[k] for c in cols) for k in range(n)]


def fp_watch(d, stop):
    """fp.bin and {ev: fp} as the measures grow; once more at the end"""
    said = 0
    while True:
        end = stop.wait(FP_EVERY)
        rows = fp_read(d)
        if len(rows) > said and (len(rows) - said >= 300 or end or len(rows) >= FP_SECS * 10):
            tmp = os.path.join(d, 'fp.bin.tmp')
            with open(tmp, 'wb') as f:
                f.write(bytes(v for r in rows for v in r))
            os.replace(tmp, os.path.join(d, 'fp.bin'))
            said = len(rows)
            emit(ev='fp', n=said, bands=len(FP_BANDS))
        if end or said >= FP_SECS * 10:
            return


def ffmpeg_cmd(ffmpeg, url, headers, start_ms, vidx, aidx, audio, bridge=None, sound=None, fp_dir=None):
    c = [ffmpeg, '-nostdin', '-hide_banner', '-loglevel', 'error', '-user_agent', UA,
         '-reconnect', '1', '-reconnect_streamed', '1', '-reconnect_on_network_error', '1', '-reconnect_delay_max', '15',
         '-rw_timeout', '30000000'] + PROBE_OPTS + tls_opts() + via(bridge) + ff_headers(headers)
    if start_ms > 0:
        c += ['-ss', f'{start_ms / 1000:.3f}']
    c += ['-copyts', '-i', url, '-map', f'0:{vidx}', '-c:v', 'copy', '-bsf:v', 'h264_mp4toannexb']
    if audio:
        c += ['-map', f'0:{aidx}', '-c:a', 'aac', '-b:a', ABR, '-ac', str(CH), '-ar', str(SR)]
        af = sound_af(ffmpeg, sound)
        if af:
            c += ['-af', af]
    if fp_dir and start_ms <= 0 and have_filters(ffmpeg, FP_FILTERS):
        fp = ['-filter_complex', fp_graph(aidx, fp_dir)]
    else:
        fp = None
    c += ['-max_muxing_queue_size', '4096', '-avoid_negative_ts', 'disabled', '-f', 'mpegts',
          '-mpegts_copyts', '1', '-muxdelay', '0', '-muxpreload', '0', 'pipe:1']
    if fp:   # (its own output: measured, then dropped)
        c = c[:1] + fp + c[1:] + ['-map', '[fp]', '-c:a', 'pcm_s16le', '-f', 'null', '-']
    return c


def plan_store(a, d, bitrate):
    """(video dir, 'ram'|'flash', punch fn, why)"""
    punch = punch_fn()
    ahead, behind = a.stream
    need = int((ahead + behind) / 1000 * bitrate / 8 * 1.15) if bitrate else 0
    why = None
    if a.video_dir:
        budget = a.budget or fs_free(a.video_dir)
        if not need:
            why = 'bitrate unknown'
        elif need > budget:
            why = f'needs {need >> 20} MiB, RAM budget {budget >> 20} MiB'
        elif fs_free(a.video_dir) < need + RAM_FLOOR:
            why = 'tmpfs short'
        elif not mem_ok():
            why = 'MemAvailable low'
        elif not can_punch(a.video_dir, punch):
            why = 'no hole punching in RAM'
        else:
            return a.video_dir, 'ram', punch, None
    win = os.path.join(d, 'win')
    os.makedirs(win, exist_ok=True)
    return win, 'flash', punch if can_punch(win, punch) else None, why


def fetch(a):
    d = a.dir
    try:
        if a.src_stdin:   # the daemon's way: the link never touches the disk (debrid links carry tokens)
            src = json.loads(sys.stdin.readline() or '{}')
        else:
            with open(os.path.join(d, 'source.json')) as f:
                src = json.load(f)
        url = src['url']
        if not re.match(r'^https?://', url):
            raise ValueError('not http(s)')
    except (OSError, ValueError, KeyError, TypeError) as e:
        fail(f'source: {e}')
    headers = src.get('headers') if isinstance(src.get('headers'), dict) else {}
    lang = src.get('lang') or a.lang
    title = str(src.get('title') or '')[:200]
    w = Window(*(a.stream or (360000, 45000)), play=a.start_ms)
    w.listen(sys.stdin)
    bridge = Bridge(a.lease or LEASE)
    t0 = time.monotonic()
    final = resolve_final(url, headers, bridge)
    t_res = time.monotonic()
    if final != url:
        url = final   # (the redacting below covers this one too: it is the address FFmpeg names)
    try:
        info = None
        for k in range(3):
            try:
                info = probe(a.ffprobe, url, headers, bridge=bridge)
                break
            except OSError as e:
                if k == 2:
                    raise
                emit(ev='net', ok=False, msg=str(e)[-200:])
                time.sleep(2 + 3 * k)
        v, au = pick(info, lang)
        t_probe = time.monotonic()
        sys.stderr.write('kinofetch: link %d ms (%s), probe %d ms\n' % ((t_res - t0) * 1000, 'redirected' if final != src['url'] else 'direct',
                                                                       (t_probe - t_res) * 1000))
    except Unsupported as e:
        fail(f'unsupported: {e}')
    except (OSError, ValueError) as e:
        fail(f'net: {e}')
    fmt = info.get('format') or {}
    dur = float(fmt.get('duration') or v.get('duration') or 0)
    base_ms = max(0, int(float(fmt.get('start_time') or 0) * 1000))
    chapters = [[max(0, int(float(c.get('start_time', 0)) * 1000)), str((c.get('tags') or {}).get('title', ''))[:80]]
                for c in (info.get('chapters') or [])][:100]   # [[start_ms, title]], as ytfetch.py's (the app's chapters)
    aus = [s for s in info.get('streams', []) if s.get('codec_type') == 'audio']
    emit(ev='meta', title=title, duration_s=round(dur), chapters=chapters,
         audios=[x for x in dict.fromkeys(track_lang(s) for s in aus) if x], audio=track_lang(au))
    bitrate = int(fmt.get('bit_rate') or 0) or (int(fmt.get('size') or 0) * 8 / dur if dur else 0)
    vdir, stored, punch, why = plan_store(a, d, bitrate)
    fps = fps_of(v)
    W_, H_ = int(v.get('width') or 0), int(v.get('height') or 0)

    roll = None
    if not a.video_only:
        try:
            roll = AudioRoll(d, silent_frame(a.ffmpeg, os.path.join(a.cache_dir or d, 'kino')), title)
        except (OSError, subprocess.SubprocessError) as e:
            fail(f'audio: {e}')

    vfd = os.open(os.path.join(vdir, 'video.h264.part'), os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o644)
    ifd = os.open(os.path.join(vdir, 'index.bin'), os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o644)
    os.write(ifd, HDR.pack(b'MGYI', 1, W_, H_, fps.numerator, fps.denominator, 0, bytes(4)))
    trim = Trimmer(w, punch)
    st = {'pos': 0, 'count': 0, 'last_dts': None, 'max_ms': 0, 'started': False, 'said': 0.0, 'from_ms': None}

    def to_ms(pts):
        return max(0, round(pts / 90) - base_ms)

    def say_video(force=False):
        now = time.monotonic()
        if force or now - st['said'] >= 0.5:
            st['said'] = now
            emit(ev='video', ms=st['max_ms'], frames=st['count'], bytes=st['pos'], waited=round(w.waited),
                 pct=min(100, round(st['max_ms'] * 100 / (dur * 1000))) if dur else 0)

    def on_video(pts, dts, au, rai):
        if pts is None:
            return
        # a restarted ffmpeg's overlap (the same bytes: ytdec already has them), in DECODING order: with B-frames a
        # frame's pts is below the one before it, so only the dts tells what came already
        if st['last_dts'] is not None and dts <= st['last_dts']:
            return
        types = nal_types(au)
        key = 5 in types or (rai and 7 in types)
        if not st['started']:
            if not key:
                return
            st['started'] = True
            st['from_ms'] = to_ms(pts)
            emit(ev='stream', ahead_ms=w.ahead, behind_ms=w.behind, need=0, video_bytes=int(fmt.get('size') or 0),
                 from_ms=st['from_ms'], fragment=0, fragments=1, dir=vdir, stored=stored, codec='h264',
                 **({'why': why} if why else {}))
        st['last_dts'] = dts
        ms = to_ms(pts)
        os.write(vfd, au)
        os.write(ifd, REC.pack(ms, st['pos'], len(au), 1 if key else 0))
        if key:
            trim.key(ms, st['pos'])
        st['pos'] += len(au)
        st['count'] += 1
        os.pwrite(ifd, struct.pack('<I', st['count']), 16)
        if ms > st['max_ms']:
            st['max_ms'] = ms
            w.fetched = ms
        trim.after_write(vfd)
        say_video()

    def maybe_roll(final=False):
        if roll is None or roll.start_ms is None:
            return
        end = roll.end_ms()
        if final:
            n, ms, frm = roll.write('audio.m4a', w.play)
            emit(ev='audio_ready', bytes=n, ms=ms, from_ms=frm)
            return
        if roll.rolls == 0:
            if end >= roll.start_ms + HEAD_MS or (dur and end >= dur * 1000 - 1000):
                n, ms, frm = roll.write('audio.head.m4a', w.play)
                emit(ev='audio_head', ms=ms, bytes=n, from_ms=frm)
                sys.stderr.write('kinofetch: first sound ready %d ms after the start (%d KB of video)\n' % ((time.monotonic() - t0) * 1000, st['pos'] >> 10))
            return
        if w.play >= roll.head_ms - ROLL_LEAD_MS and end >= max(roll.head_ms, w.play) + ROLL_MIN_MS:
            n, ms, frm = roll.write('audio.head.m4a', w.play)
            emit(ev='audio_head', ms=ms, bytes=n, from_ms=frm)

    def on_audio(pts, body):
        if roll is None:
            return
        fr = adts_frames(body)
        if pts is not None and pts < 0:   # the AAC encoder's priming, before 0
            fr = fr[min(len(fr), -pts * SR // (90000 * SPF)):]
        if fr:
            roll.add(to_ms(max(0, pts)) if pts is not None else None, fr)
            maybe_roll()

    def free_ok():
        if stored == 'ram':
            return fs_free(vdir) >= RAM_FLOOR and mem_ok()
        return fs_free(vdir) >= MIN_FREE

    def tick():
        trim.poll()
        maybe_roll()

    tries, at_ms = 0, a.start_ms
    fp_stop = threading.Event()
    fp_on = bool(getattr(a, 'fingerprint', False)) and a.start_ms <= 0 and have_filters(a.ffmpeg, FP_FILTERS)
    fp_thread = threading.Thread(target=fp_watch, args=(d, fp_stop), daemon=True) if fp_on else None
    if fp_thread:
        fp_thread.start()
    try:
        while True:
            demux = TSDemux(on_video, on_audio)
            cmd = ffmpeg_cmd(a.ffmpeg, url, headers, at_ms, v['index'], au['index'], roll is not None, bridge, getattr(a, 'sound', None),
                             d if fp_on and at_ms <= 0 else None)   # (the fingerprint: the first run from the start only)
            p = subprocess.Popen(cmd, stdin=subprocess.DEVNULL, stdout=subprocess.PIPE, stderr=subprocess.PIPE)
            errs = []
            threading.Thread(target=lambda: errs.extend(redact(p.stderr.read().decode('utf8', 'replace').splitlines(), url)[-5:]),
                             daemon=True).start()
            got = 0
            fd = p.stdout.fileno()
            try:
                while True:
                    if st['started'] and w.full(free_ok):
                        say_video(True)
                        w.wait_room(free_ok, tick)
                    r, _, _ = select.select([fd], [], [], 1.0)
                    if not r:
                        tick()
                        continue
                    b = os.read(fd, 188 * 512)
                    if not b:
                        break
                    got += len(b)
                    demux.feed(b)
            finally:
                if p.poll() is None:
                    p.kill()
                code = p.wait()
            demux.flush()
            if code == 0 and st['started']:
                break
            msg = '; '.join(errs)[-300:] or f'ffmpeg exit {code}'
            if bridge.why():
                msg += ' (' + bridge.why()[-160:] + ')'
            if not st['started'] and re.search(r'Invalid data|codec|not supported|Unsupported', msg):
                fail(f'unsupported: {msg}')
            tries = tries + 1 if got == 0 else 1
            if tries > NET_TRIES:
                fail(f'net: {msg}')
            emit(ev='net', ok=False, msg=msg)
            time.sleep(min(15, 2 ** tries))
            # on from the last frame written (its keyframe before is fetched again; the overlap is skipped)
            at_ms = max(a.start_ms, st['max_ms'] - 2000) if st['started'] else a.start_ms
            emit(ev='net', ok=True, tries=tries)
    except OSError as e:
        fail(f'net: {e}')
    finally:
        os.close(vfd)
        os.close(ifd)
    if not st['count']:
        fail('video: no frames')
    os.replace(os.path.join(vdir, 'video.h264.part'), os.path.join(vdir, 'video.h264'))
    say_video(True)
    emit(ev='video', ms=st['max_ms'], frames=st['count'], bytes=st['pos'], waited=round(w.waited), pct=100)
    if roll is not None:
        if roll.start_ms is None:
            fail('audio: no frames')
        try:
            maybe_roll(final=True)
        except OSError as e:
            fail(f'audio: {e}')
    if fp_thread:   # (the last measures written and said before done)
        fp_stop.set()
        fp_thread.join(10)
    net_flush()
    emit(ev='done')
    return 0


def probe_cmd(a):
    try:
        info = probe(a.ffprobe, a.id, {}, bridge=Bridge(a.lease or LEASE, count=False))
        v, au = pick(info)
        print(json.dumps({'ok': True, 'video': f"{v.get('codec_name')} {v.get('width')}x{v.get('height')} {v.get('pix_fmt')}",
                          'audio': f"{au.get('codec_name')} {au.get('channels')}ch {(au.get('tags') or {}).get('language', '')}",
                          'duration_s': round(float((info.get('format') or {}).get('duration') or 0))}))
        return 0
    except Unsupported as e:
        print(json.dumps({'ok': False, 'why': str(e)}))
        return 1


def request_cmd(a):
    """request: one HTTP request for the daemon, as its `ytd.js --fetch` child does it; run instead of that one while the
    clock is wrong (Node 8 cannot skip only the certificate dates; the chain and the name are checked as ever).
    {method, url, headers, body, timeoutMs} on stdin; {status, body, location?} or {error} on stdout. No redirects."""
    import http.client
    import ssl
    import urllib.parse
    try:
        q = json.loads(sys.stdin.read())
        u = urllib.parse.urlsplit(str(q['url']))
        loop = u.scheme == 'http' and u.hostname in ('127.0.0.1', 'localhost')
        if u.scheme != 'https' and not loop:
            raise ValueError('https only')
        timeout = (q.get('timeoutMs') or 10000) / 1000
        body = None if q.get('body') is None else json.dumps(q['body'], separators=(',', ':'), ensure_ascii=False).encode()
        h = dict(q.get('headers') or {})
        if body is not None:
            h['Content-Type'] = 'application/json'
        port = u.port or (80 if loop else 443)
        so = Bridge(a.lease or LEASE, count=False).connect(u.hostname, port, timeout)
        so.settimeout(timeout)
        if not loop:
            ctx = ssl.create_default_context(cafile=CA if os.path.isfile(CA) else None)
            if a.no_cert_time:
                ctx.verify_flags |= 0x200000   # OpenSSL's X509_V_FLAG_NO_CHECK_TIME
            so = ctx.wrap_socket(so, server_hostname=u.hostname)
        c = http.client.HTTPConnection(u.hostname, port, timeout=timeout)
        c.sock = so
        h.setdefault('Host', u.netloc.rpartition('@')[2])
        c.request(str(q.get('method') or 'GET'), (u.path or '/') + ('?' + u.query if u.query else ''), body=body, headers=h)
        r = c.getresponse()
        data = r.read((8 << 20) + 1)
        if len(data) > 8 << 20:
            raise ValueError('answer too big')
        out = {'status': r.status, 'body': data.decode('utf-8', 'replace')}
        if r.getheader('Date'):
            out['date'] = r.getheader('Date')[:40]
        if r.getheader('Location'):
            out['location'] = r.getheader('Location')[:2048]
    except Exception as e:  # noqa: BLE001 - every failure is the daemon's error text
        out = {'error': str(e)[:300] or type(e).__name__}
    print(json.dumps(out))
    return 0


def check_cmd(a):
    import tempfile
    with tempfile.TemporaryDirectory() as t:
        b = silent_frame(a.ffmpeg, t)
        print(json.dumps({'ok': True, 'silent_frame_bytes': len(b), 'punch': can_punch(t, punch_fn())}))
    return 0


def main(argv=None):
    ap = argparse.ArgumentParser()
    ap.add_argument('cmd', choices=('fetch', 'probe', 'check', 'livetest', 'request'))
    ap.add_argument('id', nargs='?')
    ap.add_argument('dir', nargs='?')
    ap.add_argument('--cache-dir')
    ap.add_argument('--stream', type=lambda s: tuple(int(x) for x in s.split(',')), metavar='AHEAD_MS,BEHIND_MS')
    ap.add_argument('--video-dir')
    ap.add_argument('--budget', type=int, default=0)
    ap.add_argument('--start-ms', type=int, default=0)
    ap.add_argument('--video-only', action='store_true')
    ap.add_argument('--ffmpeg', default=os.environ.get('KINO_FFMPEG', FFMPEG))
    ap.add_argument('--ffprobe', default=os.environ.get('KINO_FFPROBE', FFPROBE))
    ap.add_argument('--lang')
    ap.add_argument('--sound', choices=['', 'off', 'steady', 'dialogue'], default='')   # Kino's Sound setting (SOUND_AF)
    ap.add_argument('--fingerprint', action='store_true')   # Skip intro: measure the first FP_SECS (an episode played from its start)
    ap.add_argument('--src-stdin', action='store_true', help='fetch: the source JSON is the first line of stdin')
    # ytfetch.py's, which the daemon may pass: taken, unused
    for o in ('--height', '--info', '--pyz', '--subs', '--lease', '--node', '--uid'):
        ap.add_argument(o)
    for o in ('--avc1', '--no-cert-time', '--json'):
        ap.add_argument(o, action='store_true')
    argv = list(sys.argv[1:] if argv is None else argv)
    rest = []
    if '--' in argv:   # the daemon's "... -- <id> <dir>" (argparse in Python 3.12 refuses it after optional positionals)
        i = argv.index('--')
        argv, rest = argv[:i], argv[i + 1:]
    a = ap.parse_args(argv)
    if rest:
        a.id, a.dir = (rest + [None, None])[:2]
    if a.cmd == 'probe':
        return probe_cmd(a)
    if a.cmd == 'check':
        return check_cmd(a)
    if a.cmd == 'request':
        return request_cmd(a)
    if not a.id or not a.dir:
        fail('fetch needs <id> <dir>')
    if a.cmd == 'livetest':
        return livetest(a)
    return fetch(a)


if __name__ == '__main__':
    sys.exit(main())
