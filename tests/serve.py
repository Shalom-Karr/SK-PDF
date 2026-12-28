"""Serves site/ with the headers from site/_headers, as Cloudflare Pages does. python tests/serve.py [port]"""
import functools, http.server, pathlib, sys, threading

SITE = pathlib.Path(__file__).parent.parent / "site"
RULES = [l.strip().split(": ", 1) for l in (SITE / "_headers").read_text().split("\n\n")[0].splitlines()[1:]]


class Handler(http.server.SimpleHTTPRequestHandler):
    extensions_map = {**http.server.SimpleHTTPRequestHandler.extensions_map, ".js": "text/javascript", ".mjs": "text/javascript", ".wasm": "application/wasm", ".webp": "image/webp"}

    def end_headers(self):
        for k, v in RULES:
            self.send_header(k, v)
        super().end_headers()

    def log_message(self, *a):
        pass


def start(port=0):
    s = http.server.ThreadingHTTPServer(("127.0.0.1", port), functools.partial(Handler, directory=str(SITE)))
    threading.Thread(target=s.serve_forever, daemon=True).start()
    return f"http://127.0.0.1:{s.server_port}/"


if __name__ == "__main__":
    print(start(int(sys.argv[1]) if len(sys.argv) > 1 else 0), flush=True)
    threading.Event().wait()
