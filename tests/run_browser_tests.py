"""Run the browser test pages in headless Chrome and print their results.

usage: python tests/run_browser_tests.py [--profile DIR] [page ...]    (default: unit.html e2e.html)

--profile keeps a fixed Chrome profile (e.g. to seed demo.html data for screenshots).

Serves the repository on 127.0.0.1, opens each page in headless Chrome, and
waits for the page to POST its results to /__result.
"""
import http.server
import os
import shutil
import subprocess
import sys
import tempfile
import threading
import time

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
CHROME_CANDIDATES = [
    r"C:\Program Files\Google\Chrome\Application\chrome.exe",
    r"C:\Program Files (x86)\Google\Chrome\Application\chrome.exe",
    os.path.expandvars(r"%LOCALAPPDATA%\Google\Chrome\Application\chrome.exe"),
    "google-chrome", "chromium",
]

results = {}


class Handler(http.server.SimpleHTTPRequestHandler):
    def __init__(self, *a, **kw):
        super().__init__(*a, directory=ROOT, **kw)

    def do_POST(self):
        if self.path.startswith("/__result"):
            n = int(self.headers.get("Content-Length", 0))
            results[self.path] = self.rfile.read(n).decode("utf-8", "replace")
            self.send_response(204)
            self.end_headers()
        else:
            self.send_error(404)

    def log_message(self, *a):
        pass


def chrome():
    for c in CHROME_CANDIDATES:
        if os.path.exists(c) or shutil.which(c):
            return c
    sys.exit("Chrome not found")


def main():
    args = sys.argv[1:]
    keep = None
    if args[:1] == ["--profile"]:
        keep, args = args[1], args[2:]
    pages = args or ["unit.html", "e2e.html"]
    srv = http.server.ThreadingHTTPServer(("127.0.0.1", 0), Handler)
    port = srv.server_address[1]
    threading.Thread(target=srv.serve_forever, daemon=True).start()
    failed = False
    for page in pages:
        key = "/__result?" + page
        profile = keep or tempfile.mkdtemp(prefix="ma-test-")
        url = f"http://127.0.0.1:{port}/tests/{page}?report={page}"
        proc = subprocess.Popen([chrome(), "--headless=new", "--disable-gpu", "--no-first-run",
                                 "--no-default-browser-check", f"--user-data-dir={profile}",
                                 "--window-size=1200,1000", url],
                                stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
        t0 = time.time()
        while key not in results and time.time() - t0 < 120:
            time.sleep(0.2)
        proc.kill()
        proc.wait()
        if not keep:
            shutil.rmtree(profile, ignore_errors=True)
        out = results.get(key, "FAIL timed out waiting for results")
        print(f"== {page}\n{out}\n")
        if not out.startswith("ALL PASSED"):
            failed = True
    srv.shutdown()
    sys.exit(1 if failed else 0)


if __name__ == "__main__":
    main()
