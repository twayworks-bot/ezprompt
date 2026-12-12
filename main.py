"""ezprompt FastAPI ASGI 서버 엔트리포인트 (`main:app`).

환경변수 DEFAULT_PREFIX(기본값 "/ezprompt")를 Subpath Prefix로 사용하여
웹앱 정적 리소스, API 엔드포인트, 헬스체크(/api/status)를 서빙합니다.
"""

from __future__ import annotations

import asyncio
from datetime import datetime
import json
import os
import re
import urllib.parse
from typing import Any

from fastapi import APIRouter, FastAPI, HTTPException, Request
from fastapi.responses import HTMLResponse, JSONResponse, RedirectResponse, Response
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel
import requests

from db import ScriptDatabase


BASE_DIR = os.path.dirname(os.path.abspath(__file__))


def _load_dotenv(env_path: str) -> None:
    """외부 의존성 없이 .env 파일을 읽어 미설정 환경변수만 로드합니다."""
    if not os.path.isfile(env_path):
        return
    try:
        with open(env_path, "r", encoding="utf-8") as fp:
            for raw_line in fp:
                line = raw_line.strip()
                if not line or line.startswith("#") or "=" not in line:
                    continue
                key, value = line.split("=", 1)
                key = key.strip()
                value = value.strip()
                if len(value) >= 2 and value[0] == value[-1] and value[0] in ("'", '"'):
                    value = value[1:-1]
                if key:
                    os.environ.setdefault(key, value)
    except OSError:
        pass


_load_dotenv(os.path.join(BASE_DIR, ".env"))


def _get_gemini_config() -> dict[str, Any]:
    api_key = os.getenv("GEMINI_API_KEY", "").strip()
    model = (os.getenv("GEMINI_MODEL_NAME") or os.getenv("GEMINI_MODEL") or "gemini-2.5-flash").strip()
    raw_max_tokens = os.getenv("GEMINI_API_MAX_TOKENS", "256").strip()
    try:
        max_tokens = max(64, min(2048, int(raw_max_tokens)))
    except ValueError:
        max_tokens = 256
    return {
        "api_key": api_key,
        "enabled": bool(api_key),
        "model": model or "gemini-2.5-flash",
        "max_tokens": max_tokens,
    }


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


class VoiceResyncPayload(BaseModel):
    transcript: str
    paragraphs: list[str]
    currentIndex: int = 0


def _call_gemini_resync(
    config: dict[str, Any],
    transcript: str,
    paragraphs: list[str],
    current_index: int,
) -> dict[str, Any]:
    numbered_script = "\n".join(
        f"[{idx}] {text.strip()}" for idx, text in enumerate(paragraphs)
    )
    prompt = (
        "당신은 실시간 설교·강연 프롬프터 위치 추적기입니다.\n"
        "아래 번호가 매겨진 전체 원고와 발표자의 최근 발화를 비교하여, 발표자가 현재 읽고 있는 단락 번호를 JSON으로만 반환하세요.\n"
        "규칙:\n"
        "1. 의역, 조사/어미 변경, 고유명사 오인식이 있어도 문맥상 가장 가까운 단락 번호를 선택합니다.\n"
        "2. 최근 발화가 원고와 무관한 애드리브(개인 예화, 즉흥 인사 등)라면 paragraphIndex는 null, confidence는 0.0~0.4로 반환합니다.\n"
        "3. 반환 형식은 반드시 다음 JSON 객체만 출력합니다:\n"
        '{"paragraphIndex": number | null, "confidence": number, "reason": "짧은 한국어 사유"}\n\n'
        f"현재 단락 번호: {current_index}\n"
        f"[전체 원고]\n{numbered_script}\n\n"
        f"[발표자 최근 발화]\n{transcript.strip()}"
    )

    endpoint = (
        f"https://generativelanguage.googleapis.com/v1beta/models/"
        f"{urllib.parse.quote(config['model'], safe='-._')}:generateContent"
    )
    body = {
        "contents": [{"parts": [{"text": prompt}]}],
        "generationConfig": {
            "temperature": 0.0,
            "maxOutputTokens": config["max_tokens"],
            "responseMimeType": "application/json",
        },
    }
    resp = requests.post(
        endpoint,
        params={"key": config["api_key"]},
        json=body,
        timeout=8,
    )
    if not resp.ok:
        raise RuntimeError(f"Gemini API 오류 ({resp.status_code})")

    data = resp.json()
    candidates = data.get("candidates") or []
    if not candidates:
        return {"paragraphIndex": None, "confidence": 0.0, "reason": "empty_candidates"}

    parts = (candidates[0].get("content") or {}).get("parts") or []
    raw_text = "".join(part.get("text", "") for part in parts).strip()
    if raw_text.startswith("```"):
        raw_text = re.sub(r"^```(?:json)?\s*|\s*```$", "", raw_text, flags=re.IGNORECASE).strip()

    parsed = json.loads(raw_text)
    raw_idx = parsed.get("paragraphIndex")
    idx: int | None = None
    if isinstance(raw_idx, int) and 0 <= raw_idx < len(paragraphs):
        idx = raw_idx
    elif isinstance(raw_idx, float) and raw_idx.is_integer() and 0 <= int(raw_idx) < len(paragraphs):
        idx = int(raw_idx)

    try:
        confidence = max(0.0, min(1.0, float(parsed.get("confidence", 0.0))))
    except (TypeError, ValueError):
        confidence = 0.0

    return {
        "paragraphIndex": idx,
        "confidence": round(confidence, 3),
        "reason": str(parsed.get("reason", ""))[:120],
        "model": config["model"],
    }


@router.get("/api/voice/status")
def api_voice_status() -> dict[str, Any]:
    """Gemini API 연동 가능 여부를 반환합니다 (API 키는 노출하지 않음)."""
    cfg = _get_gemini_config()
    return {
        "gemini_enabled": cfg["enabled"],
        "model": cfg["model"],
        "max_tokens": cfg["max_tokens"],
    }


@router.post("/api/voice/resync")
async def api_voice_resync(payload: VoiceResyncPayload) -> dict[str, Any]:
    """최근 발화와 전체 원고를 Gemini Flash로 분석해 현재 단락 인덱스를 재탐색합니다."""
    cfg = _get_gemini_config()
    if not cfg["enabled"]:
        raise HTTPException(status_code=503, detail="GEMINI_API_KEY가 설정되어 있지 않습니다.")

    transcript = payload.transcript.strip()
    if len(transcript) < 4:
        raise HTTPException(status_code=400, detail="발화 텍스트가 너무 짧습니다.")
    if not payload.paragraphs:
        raise HTTPException(status_code=400, detail="원고 단락이 비어 있습니다.")

    safe_idx = max(0, min(len(payload.paragraphs) - 1, payload.currentIndex))
    try:
        return await asyncio.to_thread(
            _call_gemini_resync,
            cfg,
            transcript,
            payload.paragraphs,
            safe_idx,
        )
    except (requests.RequestException, RuntimeError) as exc:
        raise HTTPException(status_code=502, detail=str(exc)) from exc
    except (json.JSONDecodeError, ValueError) as exc:
        raise HTTPException(status_code=502, detail=f"Gemini 응답 파싱 실패: {exc}") from exc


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
if DEFAULT_PREFIX:
    @app.get("/", include_in_schema=False)
    def redirect_root_to_prefix() -> RedirectResponse:
        return RedirectResponse(url=f"{DEFAULT_PREFIX}/", status_code=307)

app.mount(f"{DEFAULT_PREFIX}/css", StaticFiles(directory=os.path.join(BASE_DIR, "css")), name="css")
app.mount(f"{DEFAULT_PREFIX}/js", StaticFiles(directory=os.path.join(BASE_DIR, "js")), name="js")
