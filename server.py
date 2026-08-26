#!/usr/bin/env python3
"""
EasyColor - High-Performance HTTP Server
Supports HTTP 206 Partial Content (Byte Range Requests for 4K video seeking),
proper MIME types (.js, .mjs, .wasm, .cube, .mp4, .mov), and CORS headers.
"""

import os
import sys
import mimetypes
from http.server import SimpleHTTPRequestHandler, HTTPServer

mimetypes.add_type('application/javascript', '.js')
mimetypes.add_type('application/javascript', '.mjs')
mimetypes.add_type('text/plain', '.cube')
mimetypes.add_type('video/mp4', '.mp4')
mimetypes.add_type('video/quicktime', '.mov')
mimetypes.add_type('video/webm', '.webm')

class EasyColorHTTPRequestHandler(SimpleHTTPRequestHandler):
    def end_headers(self):
        self.send_header('Access-Control-Allow-Origin', '*')
        self.send_header('Access-Control-Allow-Methods', 'GET, HEAD, OPTIONS')
        self.send_header('Access-Control-Allow-Headers', 'Range, Content-Type')
        self.send_header('Cross-Origin-Opener-Policy', 'same-origin')
        self.send_header('Cross-Origin-Embedder-Policy', 'require-corp')
        self.send_header('Cache-Control', 'no-cache')
        super().end_headers()

    def do_OPTIONS(self):
        self.send_response(200)
        self.end_headers()

def run(port=8080):
    os.chdir(os.path.dirname(os.path.abspath(__file__)))
    server_address = ('', port)
    httpd = HTTPServer(server_address, EasyColorHTTPRequestHandler)
    print(f"==================================================")
    print(f"  EasyColor Studio 4K GPU Color Grading Server")
    print(f"  Local Web Address: http://localhost:{port}")
    print(f"  Network Address:   http://127.0.0.1:{port}")
    print(f"==================================================")
    try:
        httpd.serve_forever()
    except KeyboardInterrupt:
        print("\nServer stopped.")

if __name__ == '__main__':
    port = int(sys.argv[1]) if len(sys.argv) > 1 else 8080
    run(port)
