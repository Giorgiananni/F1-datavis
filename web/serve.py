# Local server: like "python3 -m http.server", but with Cache-Control: no-cache,
# so edited JS and re-exported JSON show up on reload.
#   python3 web/serve.py [port]   ->  http://localhost:8000/web/

import functools
import http.server
import os
import sys

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))


class NoCacheHandler(http.server.SimpleHTTPRequestHandler):
    def end_headers(self):
        self.send_header("Cache-Control", "no-cache")
        super().end_headers()


port = int(sys.argv[1]) if len(sys.argv) > 1 else 8000
handler = functools.partial(NoCacheHandler, directory=ROOT)
with http.server.ThreadingHTTPServer(("", port), handler) as httpd:
    print(f"Serving {ROOT}\nOpen http://localhost:{port}/web/  (Ctrl+C to stop)")
    httpd.serve_forever()
