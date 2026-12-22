#!/usr/bin/env python3
"""CBlocks ローカル開発サーバー (COOP/COEPヘッダーおよびWASM/ES Modules MIME対応)"""

from __future__ import annotations

import argparse
import functools
import http.server
import json
import os
import sys
import urllib.error
import urllib.parse
import urllib.request
import webbrowser


ALLOWED_GITHUB_HOSTS = {"raw.githubusercontent.com", "gist.githubusercontent.com"}
MAX_FETCH_BYTES = 524288


class CBlocksHandler(http.server.SimpleHTTPRequestHandler):
    extensions_map = {
        **http.server.SimpleHTTPRequestHandler.extensions_map,
        ".js": "text/javascript; charset=utf-8",
        ".mjs": "text/javascript; charset=utf-8",
        ".css": "text/css; charset=utf-8",
        ".html": "text/html; charset=utf-8",
        ".json": "application/json; charset=utf-8",
        ".wasm": "application/wasm",
        ".svg": "image/svg+xml",
        ".png": "image/png",
        ".jpg": "image/jpeg",
        ".jpeg": "image/jpeg",
        ".webp": "image/webp",
        ".woff2": "font/woff2",
        ".ttf": "font/ttf",
        ".otf": "font/otf",
        ".wav": "audio/wav",
        ".mp3": "audio/mpeg",
        ".ogg": "audio/ogg",
        ".mp4": "video/mp4",
        ".webm": "video/webm",
        ".c": "text/plain; charset=utf-8",
        ".h": "text/plain; charset=utf-8",
    }

    def _send_json(self, status: int, payload: dict) -> None:
        raw = json.dumps(payload, ensure_ascii=False).encode("utf-8")
        self.send_response(status)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(raw)))
        self.end_headers()
        self.wfile.write(raw)

    def do_GET(self) -> None:
        if self.path.startswith("/api/github-fetch?"):
            parsed = urllib.parse.urlparse(self.path)
            qs = urllib.parse.parse_qs(parsed.query)
            target_url = (qs.get("url") or [""])[0].strip()
            t_parsed = urllib.parse.urlparse(target_url)
            if t_parsed.scheme != "https" or (t_parsed.hostname or "").lower() not in ALLOWED_GITHUB_HOSTS:
                self._send_json(400, {
                    "ok": False,
                    "error": "許可されたGitHubのHTTPS URL (raw.githubusercontent.com / gist.githubusercontent.com) のみ取得できます。",
                })
                return
            try:
                req = urllib.request.Request(target_url, headers={"User-Agent": "CBlocks-IDE/1.0"})
                with urllib.request.urlopen(req, timeout=8) as resp:
                    data = resp.read(MAX_FETCH_BYTES + 1)
                    if len(data) > MAX_FETCH_BYTES:
                        self._send_json(413, {"ok": False, "error": "ファイルサイズが大きすぎます (上限 512KB)。"})
                        return
                    text = data.decode("utf-8", errors="replace")
                    self._send_json(200, {"ok": True, "url": target_url, "code": text})
            except urllib.error.HTTPError as e:
                self._send_json(e.code if 400 <= e.code < 600 else 502, {
                    "ok": False,
                    "error": f"GitHubからの取得に失敗しました (HTTP {e.code})。",
                })
            except Exception as e:
                self._send_json(502, {"ok": False, "error": f"ネットワーク取得エラー: {e}"})
            return
        super().do_GET()

    def end_headers(self) -> None:
        self.send_header("Cross-Origin-Opener-Policy", "same-origin")
        self.send_header("Cross-Origin-Embedder-Policy", "require-corp")
        self.send_header("Cache-Control", "no-cache")
        super().end_headers()

    def log_message(self, format: str, *args) -> None:
        sys.stdout.write(f"[CBlocks] {self.address_string()} - {format % args}\n")
        sys.stdout.flush()


def main() -> None:
    parser = argparse.ArgumentParser(description="CBlocks local dev server")
    parser.add_argument("--port", type=int, default=8765, help="Port to listen on")
    parser.add_argument("--host", default="127.0.0.1", help="Host interface to bind")
    parser.add_argument("--open", action="store_true", help="Open browser automatically")
    args = parser.parse_args()

    root_dir = os.path.abspath(os.path.join(os.path.dirname(__file__), ".."))
    handler = functools.partial(CBlocksHandler, directory=root_dir)
    server = http.server.ThreadingHTTPServer((args.host, args.port), handler)
    url = f"http://{args.host}:{args.port}/"
    print(f"CBlocks IDE サーバーを起動しました: {url}")
    print(f"ルートディレクトリ: {root_dir}")
    print("COOP/COEP ヘッダー有効 (SharedArrayBuffer / Atomics 対応)")
    sys.stdout.flush()

    if args.open:
        webbrowser.open(url)

    try:
        server.serve_forever()
    except KeyboardInterrupt:
        print("\nCBlocks サーバーを停止します。")
    finally:
        server.server_close()


if __name__ == "__main__":
    main()
