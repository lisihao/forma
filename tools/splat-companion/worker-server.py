#!/usr/bin/env python3
"""Single-image SPZ worker. No request bodies, credentials or subprocess output are logged."""
import argparse
import base64
import hmac
import json
import os
from pathlib import Path
import signal
import subprocess
import sys
import tempfile
import threading
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import urlsplit

MAX_PHOTO = 12 * 1024 * 1024
MAX_SPZ = 128_000_000
MAX_RIG = 32 * 1024 * 1024
ENDPOINT = '/api/generate-splat-companion'
TYPES = {'image/jpeg': '.jpg', 'image/png': '.png', 'image/webp': '.webp'}


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument('--host', default='127.0.0.1')
    parser.add_argument('--port', type=int, default=8765)
    parser.add_argument('--origin', action='append', required=True, help='exact allowed browser Origin; repeatable')
    parser.add_argument('--author', required=True)
    parser.add_argument('--license', required=True)
    parser.add_argument('--timeout', type=int, default=600)
    parser.add_argument('--script', default=str(Path(__file__).with_name('local-cuda-companion.py')))
    args = parser.parse_args()
    token = os.environ.get('FORMA_SPLAT_TOKEN', '')
    if not token or not token.isascii() or any(c.isspace() for c in token):
        parser.error('FORMA_SPLAT_TOKEN must be a nonempty ASCII token without whitespace')
    if not args.author.strip() or not args.license.strip() or args.timeout <= 0:
        parser.error('author, license and positive timeout are required')
    for origin in args.origin:
        p = urlsplit(origin)
        if p.scheme not in ('http', 'https') or not p.netloc or p.path or p.query or p.fragment or p.username or p.password:
            parser.error('each origin must be an exact http(s) origin')
    # Do not silently fall back to a disk-backed temporary directory.
    if not Path('/dev/shm').is_dir():
        parser.error('/dev/shm is required for ephemeral request files (Linux tmpfs)')
    lock = threading.Lock()

    class Handler(BaseHTTPRequestHandler):
        protocol_version = 'HTTP/1.1'

        def log_message(self, *_args):
            pass

        def send_error(self, code, message=None, explain=None):
            self.respond(code, {'error': 'invalid request'})

        def setup(self):
            super().setup()
            self.connection.settimeout(30)

        def respond(self, status, data):
            body = json.dumps(data, separators=(',', ':')).encode()
            self.send_response(status)
            origin = self.headers.get('Origin')
            if origin in args.origin:
                self.send_header('Access-Control-Allow-Origin', origin)
                self.send_header('Vary', 'Origin')
            self.send_header('Content-Type', 'application/json')
            self.send_header('Cache-Control', 'no-store')
            self.send_header('X-Content-Type-Options', 'nosniff')
            self.send_header('Content-Length', str(len(body)))
            self.send_header('Connection', 'close')
            self.end_headers()
            try:
                self.wfile.write(body)
            except (BrokenPipeError, ConnectionResetError):
                pass
            self.close_connection = True

        def valid_origin(self):
            origin = self.headers.get('Origin')
            return origin is None or origin in args.origin

        def do_OPTIONS(self):
            if self.path != ENDPOINT or not self.valid_origin() or not self.headers.get('Origin'):
                return self.respond(403, {'error': 'origin not allowed'})
            if self.headers.get('Access-Control-Request-Method') != 'POST':
                return self.respond(405, {'error': 'method not allowed'})
            requested = {s.strip().lower() for s in self.headers.get('Access-Control-Request-Headers', '').split(',') if s.strip()}
            if not requested <= {'authorization', 'content-type'}:
                return self.respond(403, {'error': 'header not allowed'})
            self.send_response(204)
            self.send_header('Access-Control-Allow-Origin', self.headers['Origin'])
            self.send_header('Vary', 'Origin')
            self.send_header('Access-Control-Allow-Methods', 'POST')
            self.send_header('Access-Control-Allow-Headers', 'Authorization, Content-Type')
            self.send_header('Cache-Control', 'no-store')
            self.send_header('Content-Length', '0')
            self.end_headers()

        def do_POST(self):
            if self.path != ENDPOINT:
                return self.respond(404, {'error': 'not found'})
            if not self.valid_origin():
                return self.respond(403, {'error': 'origin not allowed'})
            auth = self.headers.get('Authorization', '')
            if not hmac.compare_digest(auth.encode(), ('Bearer ' + token).encode()):
                return self.respond(401, {'error': 'unauthorized'})
            content_type = self.headers.get('Content-Type', '').lower()
            if content_type not in TYPES:
                return self.respond(415, {'error': 'expected JPEG, PNG or WebP'})
            if self.headers.get('Transfer-Encoding') or len(self.headers.get_all('Content-Length', [])) != 1:
                return self.respond(400, {'error': 'content length required'})
            try:
                length = int(self.headers['Content-Length'])
            except ValueError:
                return self.respond(400, {'error': 'invalid content length'})
            if length < 1 or length > MAX_PHOTO:
                return self.respond(413, {'error': 'photo must be 1 byte to 12 MiB'})
            if not lock.acquire(blocking=False):
                return self.respond(503, {'error': 'worker busy; retry manually'})
            try:
                photo = self.rfile.read(length)
                if len(photo) != length:
                    return self.respond(400, {'error': 'incomplete photo'})
                with tempfile.TemporaryDirectory(prefix='forma-splat-', dir='/dev/shm') as tmp:
                    root = Path(tmp)
                    image = root / ('input' + TYPES[content_type])
                    image.write_bytes(photo)
                    del photo
                    child_env = dict(os.environ)
                    child_env.pop('FORMA_SPLAT_TOKEN', None)
                    proc = subprocess.Popen([sys.executable, args.script, '--image', str(image), '--output-dir', tmp,
                                             '--author', args.author, '--license', args.license],
                                            stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL,
                                            stderr=subprocess.DEVNULL, start_new_session=True, env=child_env)
                    try:
                        rc = proc.wait(timeout=args.timeout)
                    except subprocess.TimeoutExpired:
                        os.killpg(proc.pid, signal.SIGKILL)
                        proc.wait()
                        return self.respond(504, {'error': 'generation timed out'})
                    if rc:
                        return self.respond(502, {'error': 'generation failed'})
                    spz = root / 'companion.spz'
                    if not spz.is_file() or not 0 < spz.stat().st_size <= MAX_SPZ:
                        return self.respond(502, {'error': 'invalid generated SPZ'})
                    result = {'spz': base64.b64encode(spz.read_bytes()).decode('ascii')}
                    rig = root / 'splat-rig.json'
                    if rig.exists():
                        if not rig.is_file() or rig.stat().st_size > MAX_RIG:
                            return self.respond(502, {'error': 'invalid generated rig'})
                        try:
                            result['rig'] = json.loads(rig.read_text(encoding='utf-8'))
                        except (ValueError, UnicodeError):
                            return self.respond(502, {'error': 'invalid generated rig'})
                    return self.respond(200, result)
            except (OSError, ValueError):
                return self.respond(500, {'error': 'worker error'})
            finally:
                lock.release()

    ThreadingHTTPServer((args.host, args.port), Handler).serve_forever()


if __name__ == '__main__':
    main()
