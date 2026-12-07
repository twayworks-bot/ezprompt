"""ezprompt FastAPI ASGI 서버 엔트리포인트 (`main:app`).

환경변수 DEFAULT_PREFIX(기본값 "/ezprompt")를 Subpath Prefix로 사용하여
웹앱 정적 리소스, API 엔드포인트, 헬스체크(/api/status)를 서빙합니다.
"""

from __future__ import annotations

from datetime import datetime
import json
import os
import re
import urllib.parse
from typing import Any

from fastapi import APIRouter, FastAPI, HTTPException, Request
from fastapi.responses import HTMLResponse, JSONResponse, Response
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel

from db import ScriptDatabase


BASE_DIR = os.path.dirname(os.path.abspath(__file__))


def normalize_prefix(raw: str | None) -> str:
    """URL subpath prefix를 '/ezprompt' 또는 '' 형태로 정규화합니다."""
    if not raw:
        return ""
    cleaned = raw.strip()
    if not cleaned or cleaned == "/":
        return ""
    if not cleaned.startswith("/"):
        cleaned = "/" + cleaned
    return cleaned.rstrip("/")


DEFAULT_PREFIX = normalize_prefix(os.getenv("DEFAULT_PREFIX", "/ezprompt"))

db = ScriptDatabase()
app = FastAPI(
    title="ezprompt",
    docs_url=f"{DEFAULT_PREFIX}/docs",
    openapi_url=f"{DEFAULT_PREFIX}/openapi.json",
)
router = APIRouter(prefix=DEFAULT_PREFIX)


class ScriptPayload(BaseModel):
    title: str = ""
    content: str = ""
    note: str = "원고 저장"


@router.get("/api/status")
def api_status() -> dict[str, Any]:
    """컨테이너 헬스체크 및 서버 상태 확인 엔드포인트."""
    return {
        "status": "ok",
        "prefix": DEFAULT_PREFIX,
        "db_path": db.db_path,
    }


@router.get("/api/scripts")
def api_list_scripts() -> dict[str, Any]:
    return {"scripts": db.list_scripts()}


@router.post("/api/scripts", status_code=201)
def api_create_script(payload: ScriptPayload) -> dict[str, Any]:
    created = db.create_script(
        title=payload.title,
        content=payload.content,
        note=payload.note or "최초 저장",
    )
    return {"script": created}


@router.get("/api/scripts/{script_id}")
def api_get_script(script_id: int) -> dict[str, Any]:
    script = db.get_script(script_id)
    if script is None:
        raise HTTPException(status_code=404, detail="원고를 찾을 수 없습니다.")
    return {"script": script}


@router.put("/api/scripts/{script_id}")
def api_update_script(script_id: int, payload: ScriptPayload) -> dict[str, Any]:
    updated = db.update_script(
        script_id=script_id,
        title=payload.title,
        content=payload.content,
        note=payload.note or "원고 수정",
    )
    if updated is None:
        raise HTTPException(status_code=404, detail="원고를 찾을 수 없습니다.")
    return {"script": updated}


@router.delete("/api/scripts/{script_id}")
def api_delete_script(script_id: int) -> dict[str, Any]:
    deleted = db.delete_script(script_id)
    if not deleted:
        raise HTTPException(status_code=404, detail="원고를 찾을 수 없습니다.")
    return {"ok": True}


@router.post("/api/scripts/{script_id}/restore/{rev_id}")
def api_restore_revision(script_id: int, rev_id: int) -> dict[str, Any]:
    restored = db.restore_revision(script_id, rev_id)
    if restored is None:
        raise HTTPException(status_code=404, detail="원고 또는 해당 수정 이력을 찾을 수 없습니다.")
    return {"script": restored}


@router.get("/api/scripts/{script_id}/download")
def api_download_script(script_id: int) -> Response:
    script = db.get_script(script_id)
    if script is None:
        raise HTTPException(status_code=404, detail="원고를 찾을 수 없습니다.")
    safe_title = re.sub(r'[\\/:*?"<>|]+', "_", script["title"]).strip() or f"script_{script_id}"
    quoted = urllib.parse.quote(f"{safe_title}.txt")
    return Response(
        content=script["content"].encode("utf-8"),
        media_type="text/plain; charset=utf-8",
        headers={"Content-Disposition": f"attachment; filename*=UTF-8''{quoted}"},
    )


@router.get("/api/backup")
def api_export_backup() -> Response:
    backup = db.export_backup()
    stamp = datetime.now().strftime("%Y%m%d_%H%M%S")
    quoted = urllib.parse.quote(f"ezprompt_backup_{stamp}.json")
    raw = json.dumps(backup, ensure_ascii=False, indent=2).encode("utf-8")
    return Response(
        content=raw,
        media_type="application/json; charset=utf-8",
        headers={"Content-Disposition": f"attachment; filename*=UTF-8''{quoted}"},
    )


@router.post("/api/restore-backup")
async def api_restore_backup(request: Request) -> JSONResponse:
    try:
        body = await request.json()
        result = db.import_backup(body)
        return JSONResponse({"ok": True, **result})
    except (ValueError, json.JSONDecodeError) as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc


def _render_index_html() -> str:
    index_path = os.path.join(BASE_DIR, "index.html")
    with open(index_path, "r", encoding="utf-8") as fp:
        html = fp.read()

    base_href = f"{DEFAULT_PREFIX}/" if DEFAULT_PREFIX else "/"
    injection = (
        f'<base href="{base_href}" />\n'
        f'  <script>window.__APP_PREFIX__ = {json.dumps(DEFAULT_PREFIX)};</script>'
    )
    return html.replace("<head>", f"<head>\n  {injection}", 1)


@router.get("", response_class=HTMLResponse)
@router.get("/", response_class=HTMLResponse)
@router.get("/index.html", response_class=HTMLResponse)
def serve_index() -> HTMLResponse:
    return HTMLResponse(
        content=_render_index_html(),
        headers={"Cache-Control": "no-store, no-cache, must-revalidate"},
    )


app.include_router(router)
app.mount(f"{DEFAULT_PREFIX}/css", StaticFiles(directory=os.path.join(BASE_DIR, "css")), name="css")
app.mount(f"{DEFAULT_PREFIX}/js", StaticFiles(directory=os.path.join(BASE_DIR, "js")), name="js")
