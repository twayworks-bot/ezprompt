"""ezprompt 로컬 HTTP 서버 및 SQLite REST API 실행기.

정적 웹앱 파일 서빙과 함께 SQLite 기반 원고 관리(/api/scripts),
버전 복원, 개별 다운로드, 전체 백업/복원 API를 제공합니다.
"""

from __future__ import annotations

from datetime import datetime
import functools
import http.server
import json
import os
import re
import socket
import socketserver
import threading
import urllib.parse
import webbrowser

from db import ScriptDatabase


DEFAULT_PORT = 5000
HOST = "127.0.0.1"


def normalize_prefix(raw: str | None) -> str:
    if not raw:
        return ""
    cleaned = raw.strip()
    if not cleaned or cleaned == "/":
        return ""
    if not cleaned.startswith("/"):
        cleaned = "/" + cleaned
    return cleaned.rstrip("/")


DEFAULT_PREFIX = normalize_prefix(os.getenv("DEFAULT_PREFIX", "/ezprompt"))


class EzPromptHandler(http.server.SimpleHTTPRequestHandler):
    """정적 파일 서빙 + SQLite 원고 관리 REST API 핸들러."""

    extensions_map = {
        **http.server.SimpleHTTPRequestHandler.extensions_map,
        ".js": "application/javascript; charset=utf-8",
        ".css": "text/css; charset=utf-8",
        ".html": "text/html; charset=utf-8",
        ".json": "application/json; charset=utf-8",
    }

    def __init__(self, *args, db: ScriptDatabase, prefix: str = DEFAULT_PREFIX, **kwargs) -> None:
        self.db = db
        self.prefix = prefix
        super().__init__(*args, **kwargs)

    def _strip_prefix(self, raw_path: str) -> str | None:
        if not self.prefix:
            return raw_path
        if raw_path == self.prefix:
            return "/"
        if raw_path.startswith(self.prefix + "/"):
            return raw_path[len(self.prefix):]
        return None

    def end_headers(self) -> None:
        self.send_header("Cache-Control", "no-store, no-cache, must-revalidate")
        super().end_headers()

    def _send_json(self, status: int, data: object) -> None:
        body = json.dumps(data, ensure_ascii=False).encode("utf-8")
        self.send_response(status)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def _send_download(self, filename: str, content_type: str, raw_bytes: bytes) -> None:
        quoted = urllib.parse.quote(filename)
        self.send_response(200)
        self.send_header("Content-Type", content_type)
        self.send_header("Content-Disposition", f"attachment; filename*=UTF-8''{quoted}")
        self.send_header("Content-Length", str(len(raw_bytes)))
        self.end_headers()
        self.wfile.write(raw_bytes)

    def _read_json_body(self) -> dict:
        length = int(self.headers.get("Content-Length", "0"))
        if length <= 0:
            return {}
        raw = self.rfile.read(length).decode("utf-8")
        return json.loads(raw)

    def do_GET(self) -> None:
        parsed = urllib.parse.urlparse(self.path)
        path = self._strip_prefix(parsed.path)
        if path is None:
            self._send_json(404, {"error": "Not Found"})
            return

        if path == "/api/status":
            self._send_json(200, {"status": "ok", "prefix": self.prefix, "db_path": self.db.db_path})
            return

        if path in ("", "/", "/index.html"):
            index_file = os.path.join(os.path.dirname(os.path.abspath(__file__)), "index.html")
            with open(index_file, "r", encoding="utf-8") as fp:
                html = fp.read()
            base_href = f"{self.prefix}/" if self.prefix else "/"
            injection = f'<base href="{base_href}" />\n  <script>window.__APP_PREFIX__ = {json.dumps(self.prefix)};</script>'
            body = html.replace("<head>", f"<head>\n  {injection}", 1).encode("utf-8")
            self.send_response(200)
            self.send_header("Content-Type", "text/html; charset=utf-8")
            self.send_header("Content-Length", str(len(body)))
            self.end_headers()
            self.wfile.write(body)
            return

        if path == "/api/scripts":
            self._send_json(200, {"scripts": self.db.list_scripts()})
            return

        if path == "/api/backup":
            backup = self.db.export_backup()
            stamp = datetime.now().strftime("%Y%m%d_%H%M%S")
            raw = json.dumps(backup, ensure_ascii=False, indent=2).encode("utf-8")
            self._send_download(f"ezprompt_backup_{stamp}.json", "application/json; charset=utf-8", raw)
            return

        m_download = re.fullmatch(r"/api/scripts/(\d+)/download", path)
        if m_download:
            script_id = int(m_download.group(1))
            script = self.db.get_script(script_id)
            if script is None:
                self._send_json(404, {"error": "원고를 찾을 수 없습니다."})
                return
            safe_title = re.sub(r'[\\/:*?"<>|]+', "_", script["title"]).strip() or f"script_{script_id}"
            raw = script["content"].encode("utf-8")
            self._send_download(f"{safe_title}.txt", "text/plain; charset=utf-8", raw)
            return

        m_detail = re.fullmatch(r"/api/scripts/(\d+)", path)
        if m_detail:
            script_id = int(m_detail.group(1))
            script = self.db.get_script(script_id)
            if script is None:
                self._send_json(404, {"error": "원고를 찾을 수 없습니다."})
                return
            self._send_json(200, {"script": script})
            return

        self.path = path
        super().do_GET()

    def do_POST(self) -> None:
        parsed = urllib.parse.urlparse(self.path)
        path = self._strip_prefix(parsed.path)
        if path is None:
            self._send_json(404, {"error": "Not Found"})
            return

        try:
            if path == "/api/scripts":
                body = self._read_json_body()
                created = self.db.create_script(
                    title=body.get("title", ""),
                    content=body.get("content", ""),
                    note=body.get("note", "최초 저장"),
                )
                self._send_json(201, {"script": created})
                return

            if path == "/api/restore-backup":
                body = self._read_json_body()
                result = self.db.import_backup(body)
                self._send_json(200, {"ok": True, **result})
                return

            m_restore = re.fullmatch(r"/api/scripts/(\d+)/restore/(\d+)", path)
            if m_restore:
                script_id = int(m_restore.group(1))
                rev_id = int(m_restore.group(2))
                restored = self.db.restore_revision(script_id, rev_id)
                if restored is None:
                    self._send_json(404, {"error": "원고 또는 해당 수정 이력을 찾을 수 없습니다."})
                    return
                self._send_json(200, {"script": restored})
                return

            self._send_json(404, {"error": "지원하지 않는 API 경로입니다."})
        except (ValueError, json.JSONDecodeError) as exc:
            self._send_json(400, {"error": str(exc)})

    def do_PUT(self) -> None:
        parsed = urllib.parse.urlparse(self.path)
        path = self._strip_prefix(parsed.path)
        m_update = re.fullmatch(r"/api/scripts/(\d+)", path or "")
        if not m_update:
            self._send_json(404, {"error": "지원하지 않는 API 경로입니다."})
            return

        try:
            script_id = int(m_update.group(1))
            body = self._read_json_body()
            updated = self.db.update_script(
                script_id=script_id,
                title=body.get("title", ""),
                content=body.get("content", ""),
                note=body.get("note", "원고 수정"),
            )
            if updated is None:
                self._send_json(404, {"error": "원고를 찾을 수 없습니다."})
                return
            self._send_json(200, {"script": updated})
        except (ValueError, json.JSONDecodeError) as exc:
            self._send_json(400, {"error": str(exc)})

    def do_DELETE(self) -> None:
        parsed = urllib.parse.urlparse(self.path)
        path = self._strip_prefix(parsed.path)
        m_del = re.fullmatch(r"/api/scripts/(\d+)", path or "")
        if not m_del:
            self._send_json(404, {"error": "지원하지 않는 API 경로입니다."})
            return

        script_id = int(m_del.group(1))
        deleted = self.db.delete_script(script_id)
        if not deleted:
            self._send_json(404, {"error": "원고를 찾을 수 없습니다."})
            return
        self._send_json(200, {"ok": True})


class ReusableTCPServer(socketserver.ThreadingMixIn, socketserver.TCPServer):
    allow_reuse_address = True
    daemon_threads = True


def find_available_port(host: str, start_port: int, max_tries: int = 20) -> int:
    """사용 가능한 로컬 포트를 찾아 반환합니다."""
    for offset in range(max_tries):
        port = start_port + offset
        with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as sock:
            if sock.connect_ex((host, port)) != 0:
                return port
    raise RuntimeError(f"{start_port}~{start_port + max_tries - 1} 범위에서 사용 가능한 포트를 찾지 못했습니다.")


def main() -> None:
    root_dir = os.path.dirname(os.path.abspath(__file__))
    db = ScriptDatabase()
    port = find_available_port(HOST, DEFAULT_PORT)
    url = f"http://{HOST}:{port}{DEFAULT_PREFIX}/index.html"

    handler = functools.partial(EzPromptHandler, directory=root_dir, db=db, prefix=DEFAULT_PREFIX)
    with ReusableTCPServer((HOST, port), handler) as httpd:
        print("==========================================")
        print(" ezprompt 서버가 실행되었습니다.")
        print(f" 접속 주소: {url}")
        print(f" SQLite DB: {db.db_path}")
        print(" 종료하려면 Ctrl+C 를 누르세요.")
        print("==========================================")

        threading.Timer(0.6, lambda: webbrowser.open(url)).start()
        try:
            httpd.serve_forever()
        except KeyboardInterrupt:
            print("\n서버를 종료합니다.")


if __name__ == "__main__":
    main()
