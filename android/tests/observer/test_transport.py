"""Synthetic test transport only; no application, CONTROL, SHOP, or production secrets."""
import http.server, pathlib, ssl
p=pathlib.Path('.')
class Fake(http.server.BaseHTTPRequestHandler):
    def do_GET(self):
        if self.path!='/v1/observer/availability' or not self.connection.getpeercert():
            self.send_error(404);return
        if not (p/'sample').is_file():self.send_error(503);return
        body=(p/'sample').read_bytes()
        self.send_response(200);self.send_header('Content-Type','text/plain; charset=us-ascii')
        self.send_header('Content-Length',str(len(body)));self.send_header('Cache-Control','no-store')
        self.end_headers();self.wfile.write(body)
    def log_message(self,*a):pass
s=http.server.ThreadingHTTPServer(('127.0.0.1',18443),Fake)
ctx=ssl.SSLContext(ssl.PROTOCOL_TLS_SERVER);ctx.minimum_version=ssl.TLSVersion.TLSv1_2
ctx.verify_mode=ssl.CERT_REQUIRED;ctx.load_cert_chain('peer.pem','peer.key');ctx.load_verify_locations('ca.pem')
s.socket=ctx.wrap_socket(s.socket,server_side=True);s.serve_forever()
