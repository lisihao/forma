import base64
import http.client
import json
import os
from pathlib import Path
import socket
import subprocess
import sys
import tempfile
import time
import unittest

HERE = Path(__file__).parent


class WorkerTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.temp = tempfile.TemporaryDirectory()
        root = Path(cls.temp.name)
        # The fake generator uses synthetic bytes and never performs model inference.
        cls.fake = root / 'fake.py'
        cls.fake.write_text('''import argparse,json,pathlib,time
p=argparse.ArgumentParser()
p.add_argument('--image'); p.add_argument('--output-dir'); p.add_argument('--author'); p.add_argument('--license')
a=p.parse_args(); data=pathlib.Path(a.image).read_bytes()
if data == b'fail': raise SystemExit(1)
if data == b'slow': time.sleep(3)
r=pathlib.Path(a.output_dir); (r/'companion.spz').write_bytes(b'fake-spz'); (r/'splat-rig.json').write_text(json.dumps({'source':'fake'}))
''')
        sock = socket.socket()
        sock.bind(('127.0.0.1', 0))
        cls.port = sock.getsockname()[1]
        sock.close()
        # CI may run on macOS without /dev/shm. Only synthetic test data uses the
        # test temporary directory; production itself always requires /dev/shm.
        runner = root / 'runner.py'
        runner.write_text('''import os,pathlib,runpy,sys,tempfile
if not pathlib.Path('/dev/shm').is_dir():
 old_is_dir=pathlib.Path.is_dir
 pathlib.Path.is_dir=lambda self: True if str(self)=='/dev/shm' else old_is_dir(self)
 old_temp=tempfile.TemporaryDirectory
 def temp(*a,**kw):
  kw['dir']=os.environ['TEST_TMP']; return old_temp(*a,**kw)
 tempfile.TemporaryDirectory=temp
runpy.run_path(sys.argv.pop(1),run_name='__main__')
''')
        env = dict(os.environ, FORMA_SPLAT_TOKEN='test-token', TEST_TMP=cls.temp.name)
        cls.server = subprocess.Popen([sys.executable, str(runner), str(HERE / 'worker-server.py'), '--port', str(cls.port),
            '--origin', 'https://forma.test', '--author', 'test', '--license', 'test', '--timeout', '1',
            '--script', str(cls.fake)], env=env, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
        for _ in range(100):
            try:
                with socket.create_connection(('127.0.0.1', cls.port), timeout=.1): break
            except OSError: time.sleep(.02)
        else: raise RuntimeError('worker did not start')

    @classmethod
    def tearDownClass(cls):
        cls.server.terminate()
        cls.server.wait(timeout=5)
        cls.temp.cleanup()

    def request(self, body=b'photo', **headers):
        conn = http.client.HTTPConnection('127.0.0.1', self.port, timeout=5)
        conn.request('POST', '/api/generate-splat-companion', body, {'Authorization': 'Bearer test-token',
                     'Content-Type': 'image/png', 'Origin': 'https://forma.test', **headers})
        response = conn.getresponse()
        result = response.status, dict(response.getheaders()), json.loads(response.read())
        conn.close()
        return result

    def test_success_and_failure_boundaries(self):
        status, headers, result = self.request()
        self.assertEqual(status, 200)
        self.assertEqual(base64.b64decode(result['spz']), b'fake-spz')
        self.assertEqual(result['rig'], {'source': 'fake'})
        self.assertEqual(headers['Access-Control-Allow-Origin'], 'https://forma.test')
        self.assertEqual(headers['Cache-Control'], 'no-store')
        self.assertEqual(self.request(Authorization='Bearer wrong')[0], 401)
        self.assertEqual(self.request(Origin='https://evil.test')[0], 403)
        self.assertEqual(self.request(**{'Content-Type': 'text/plain'})[0], 415)
        self.assertEqual(self.request(b'')[0], 413)
        self.assertEqual(self.request(b'fail')[0], 502)
        self.assertEqual(self.request(b'slow')[0], 504)
        self.assertEqual(list(Path(self.temp.name).glob('forma-splat-*')), [])

    def test_preflight(self):
        conn = http.client.HTTPConnection('127.0.0.1', self.port)
        conn.request('OPTIONS', '/api/generate-splat-companion', headers={'Origin':'https://forma.test',
            'Access-Control-Request-Method':'POST', 'Access-Control-Request-Headers':'authorization,content-type'})
        response = conn.getresponse()
        self.assertEqual(response.status, 204)
        self.assertEqual(response.getheader('Access-Control-Allow-Origin'), 'https://forma.test')
        response.read(); conn.close()

if __name__ == '__main__': unittest.main()
