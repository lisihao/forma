# SPDX-License-Identifier: MIT
"""Forma GPU Worker 1. A notebook-friendly, dependency-free reference adapter."""
import base64
import hashlib
import json
import math
import secrets
import struct
import threading
import time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

PROTOCOL = 'forma.gpu3d/1'
METHOD = {'sam3d-body': 'gpu3d.extract_body_pose', 'sam3d-objects': 'gpu3d.reconstruct_object',
          'trellis2': 'gpu3d.generate_asset', 'trellis3': 'gpu3d.generate_asset',
          'preview-mesh': 'gpu3d.generate_asset'}
MAX_INPUT = 8 * 1024 * 1024
MAX_RESULT = 16 * 1024 * 1024


def preview_mesh(task, progress, cancelled):
    """Original protocol calibration object. No learned model and no image inference."""
    progress(30)
    profile = [(0.001, 0), (.26, 0), (.28, .015), (.29, .07), (.32, .16),
               (.35, .31), (.34, .43), (.31, .54), (.24, .63), (.15, .72),
               (.135, .83), (.15, .9), (.17, .92), (.15, .93), (.12, .91), (.11, .82), (.001, .79)]
    verts, indices, normals = [], [], []
    n = 72
    for j, (r, h) in enumerate(profile):
        if cancelled.is_set():
            raise InterruptedError()
        lo, hi = profile[max(0, j-1)], profile[min(len(profile)-1, j+1)]
        dr, dh = hi[0]-lo[0], hi[1]-lo[1]
        d = math.hypot(dr, dh)
        for i in range(n):
            a = math.tau*i/n
            x, z = math.cos(a), math.sin(a)
            verts.extend([r*x, h, r*z])
            normals.extend([dh*x/d, -dr/d, dh*z/d])
            if j:
                k, l = j*n+i, j*n+(i+1) % n
                indices.extend([k-n, k, l, k-n, l, l-n])
    vb = struct.pack('<%df' % len(verts), *verts)
    nb = struct.pack('<%df' % len(normals), *normals)
    ib = struct.pack('<%dH' % len(indices), *indices)
    data = vb+nb+ib
    doc = {'asset': {'version': '2.0'}, 'scene': 0, 'scenes': [{'nodes': [0]}],
           'nodes': [{'mesh': 0}], 'buffers': [{'byteLength': len(data)}],
           'bufferViews': [{'buffer': 0, 'byteOffset': pos, 'byteLength': len(buf)}
                           for pos, buf in [(0, vb), (len(vb), nb), (len(vb)+len(nb), ib)]],
           'accessors': [{'bufferView': 0, 'componentType': 5126, 'count': len(verts)//3,
                          'type': 'VEC3', 'min': [-.35, 0, -.35], 'max': [.35, .93, .35]},
                         {'bufferView': 1, 'componentType': 5126, 'count': len(verts)//3, 'type': 'VEC3'},
                         {'bufferView': 2, 'componentType': 5123, 'count': len(indices), 'type': 'SCALAR'}],
           'meshes': [{'primitives': [{'attributes': {'POSITION': 0, 'NORMAL': 1}, 'indices': 2, 'material': 0}]}],
           'materials': [{'pbrMetallicRoughness': {'baseColorFactor': [.07, .42, .40, 1],
                                                   'metallicFactor': .08, 'roughnessFactor': .22}}]}
    raw = json.dumps(doc, separators=(',', ':')).encode()
    raw += b' ' * (-len(raw) % 4)
    progress(90)
    return (struct.pack('<4s4I', b'glTF', 2, 28+len(raw)+len(data), len(raw), 0x4e4f534a)
            + raw + struct.pack('<2I', len(data), 0x004e4942) + data)


def hardware():
    try:
        import torch
        p = torch.cuda.get_device_properties(0)
        return p.name, int(p.total_memory/1048576)
    except (ImportError, RuntimeError, AssertionError, AttributeError):
        return 'CPU', 0


def start(handlers=None, port=0, *, gpu=None, lifetime=900):
    """handlers[name](task, progress, cancelled) -> bytes (GLB) or forma.pose/1 dict.
    task.input, if present, contains 'bytes' and 'mime' only. No URL fetching or shell calls.
    """
    callbacks = dict(handlers or {'preview-mesh': preview_mesh})
    if not set(callbacks) <= set(METHOD) or not all(map(callable, callbacks.values())):
        raise ValueError('Invalid adapter')
    device, memory = gpu or hardware()
    caps = dict(protocol=PROTOCOL, gpu=device, memoryMiB=memory, primitives=list(callbacks),
                simulated='preview-mesh' in callbacks, maxInputBytes=MAX_INPUT)
    ttl = max(1, min(900, int(lifetime)))
    lock = threading.Lock()
    code = secrets.token_urlsafe(32)
    auth = dict(pair=code, session='', until=time.monotonic()+300)
    jobs = {}

    def revoke():
        for job in jobs.values():
            job['cancel'].set()
        jobs.clear()
        auth.update(pair='', session='', until=0)

    def expire():
        with lock:
            if time.monotonic() >= auth['until']:
                revoke()

    def schedule(seconds):
        timer = threading.Timer(seconds+.05, expire)
        timer.daemon = True
        timer.start()

    def work(task, job):
        def progress(value):
            with lock:
                job['state'] = dict(status='running', progress=min(99, max(0, int(value))))
        try:
            progress(1)
            result = callbacks[task['primitive']](task, progress, job['cancel'])
            kind = 'pose' if task['primitive'] == 'sam3d-body' else 'glb'
            binary = json.dumps(result, allow_nan=False).encode() if kind == 'pose' else bytes(result)
            if not 0 < len(binary) <= MAX_RESULT:
                raise ValueError()
            with lock:
                if not job['cancel'].is_set():
                    job.update(data=binary, state=dict(status='succeeded', kind=kind, bytes=len(binary),
                                                      sha256=hashlib.sha256(binary).hexdigest()))
        except Exception:
            with lock:
                job['state'] = dict(status='failed')

    class Handler(BaseHTTPRequestHandler):
        def log_message(self, *args):
            pass  # no headers, paths, prompt or assets in logs

        def send(self, status, payload):
            binary = isinstance(payload, bytes)
            body = payload if binary else json.dumps(payload).encode()
            self.send_response(status)
            self.send_header('Content-Type', 'application/octet-stream' if binary else 'application/json')
            self.send_header('Cache-Control', 'no-store')
            self.send_header('Content-Length', str(len(body)))
            self.end_headers()
            self.wfile.write(body)

        def dispatch(self):
            self.connection.settimeout(30)
            pair = self.path == '/v1/session' and self.command == 'POST'
            field = 'pair' if pair else 'session'
            def allowed():
                return (time.monotonic() < auth['until'] and auth[field] and
                        secrets.compare_digest(self.headers.get('Authorization', ''), 'Bearer '+auth[field]))
            with lock:
                if not allowed():
                    return 401, {}
            if self.command == 'POST':
                n = int(self.headers.get('Content-Length', -1))
                if not 0 < n <= 11260000:
                    return 413, {}
                task = json.loads(self.rfile.read(n))
            with lock:
                if not allowed():
                    return 401, {}
                if pair:
                    if task != {'protocol': PROTOCOL}:
                        return 400, {}
                    auth.update(pair='', session=secrets.token_urlsafe(32), until=time.monotonic()+ttl)
                    schedule(ttl)
                    return 200, dict(accessToken=auth['session'], ttlSeconds=ttl)
                if self.command == 'GET' and self.path == '/v1/capabilities':
                    return 200, caps
                if self.command == 'DELETE' and self.path == '/v1/session':
                    revoke()
                    return 200, {}
                if self.command == 'POST' and self.path == '/v1/jobs':
                    if len(jobs) >= 4:
                        return 429, {}
                    name = task['primitive']
                    if (name not in callbacks or METHOD[name] != task['method'] or
                        not isinstance(task['description'], str) or len(task['description']) > 650 or
                        set(task) - {'primitive', 'method', 'description', 'input'}):
                        return 400, {}
                    if 'input' in task:
                        f = task['input']
                        data = base64.b64decode(f['base64'], validate=True)
                        if not 0 < len(data) <= MAX_INPUT or f['mime'] not in {
                                'image/png','image/jpeg','image/webp','model/gltf-binary'}:
                            return 400, {}
                        task['input'] = dict(mime=f['mime'], bytes=data)
                    if name.startswith('sam3d-') and not task.get('input', {}).get('mime', '').startswith('image/'):
                        return 400, {}
                    key = secrets.token_hex(16)
                    job = jobs[key] = dict(cancel=threading.Event(), state=dict(status='queued', progress=0))
                    threading.Thread(target=work, args=(task, job), daemon=True).start()
                    return 202, dict(id=key)
                parts = self.path.split('/')
                if parts[:3] == ['', 'v1', 'jobs'] and len(parts) in (4, 5):
                    job = jobs.get(parts[3])
                    if not job:
                        return 404, {}
                    if self.command == 'DELETE' and len(parts) == 4:
                        job['cancel'].set()
                        del jobs[parts[3]]
                        return 200, {}
                    if self.command == 'GET':
                        if len(parts) == 4:
                            return 200, job['state']
                        if parts[4] == 'result' and 'data' in job:
                            return 200, job['data']
                return 404, {}

        def handle_request(self):
            try:
                status, payload = self.dispatch()
            except (KeyError, ValueError, TypeError, TimeoutError):
                status, payload = 400, {}
            self.send(status, payload)
        do_GET = do_POST = do_DELETE = handle_request

    schedule(300)
    httpd = ThreadingHTTPServer(('127.0.0.1', port), Handler)
    httpd.daemon_threads = True
    threading.Thread(target=httpd.serve_forever, daemon=True).start()
    return httpd, 'http://127.0.0.1:'+str(httpd.server_port), code
