# SPDX-License-Identifier: GPL-3.0-or-later
"""A tiny HTTP server with Range support for the fetcher tests: range_server.py <folder> <port> [--drop-after BYTES]
--drop-after: each connection is cut after this many body bytes (the fetcher must reconnect and go on)."""
import http.server
import os
import re
import sys

ROOT = sys.argv[1]
DROP = int(sys.argv[sys.argv.index('--drop-after') + 1]) if '--drop-after' in sys.argv else 0


class H(http.server.BaseHTTPRequestHandler):
    protocol_version = 'HTTP/1.1'

    def log_message(self, *a):
        pass

    def do_HEAD(self):
        self.serve(False)

    def do_GET(self):
        self.serve(True)

    def serve(self, body):
        if self.path.startswith('/r/'):   # a resolve link: 302 to the file
            self.send_response(302)
            self.send_header('Location', '/' + self.path[3:])
            self.send_header('Content-Length', '0')
            self.end_headers()
            return
        p = os.path.join(ROOT, os.path.basename(self.path.split('?')[0]))
        if not os.path.isfile(p):
            self.send_response(404)
            self.send_header('Content-Length', '0')
            self.end_headers()
            return
        size = os.path.getsize(p)
        m = re.match(r'bytes=(\d+)-(\d*)', self.headers.get('Range', ''))
        s, e = (int(m.group(1)), int(m.group(2) or size - 1)) if m else (0, size - 1)
        e = min(e, size - 1)
        self.send_response(206 if m else 200)
        self.send_header('Accept-Ranges', 'bytes')
        self.send_header('Content-Type', 'video/x-matroska')
        self.send_header('Content-Length', str(e - s + 1))
        if m:
            self.send_header('Content-Range', f'bytes {s}-{e}/{size}')
        self.end_headers()
        if not body:
            return
        sent = 0
        with open(p, 'rb') as f:
            f.seek(s)
            left = e - s + 1
            try:
                while left > 0:
                    b = f.read(min(left, 65536))
                    self.wfile.write(b)
                    left -= len(b)
                    sent += len(b)
                    if DROP and sent >= DROP:
                        self.close_connection = True
                        self.connection.shutdown(2)
                        return
            except (BrokenPipeError, ConnectionResetError, OSError):
                return


http.server.ThreadingHTTPServer(('127.0.0.1', int(sys.argv[2])), H).serve_forever()
