"""ezprompt SQLite 데이터베이스 계층.

원고 항목(scripts)과 수정 이력(script_revisions)을 관리하며,
원고 복원 및 전체 백업/복원 기능을 제공합니다.
"""

from __future__ import annotations

from contextlib import contextmanager
from datetime import datetime
import os
import re
import sqlite3
from typing import Any, Iterator


BASE_DIR = os.path.dirname(os.path.abspath(__file__))
DEFAULT_DB_PATH = os.path.join(BASE_DIR, "data", "ezprompt.db")


def resolve_db_path(db_path: str | None = None) -> str:
    """환경변수(DB_PATH, EZPROMPT_DB_PATH) 또는 기본 경로에서 SQLite DB 경로를 결정합니다."""
    if db_path:
        return db_path
    env_path = os.getenv("DB_PATH") or os.getenv("EZPROMPT_DB_PATH")
    return env_path.strip() if env_path and env_path.strip() else DEFAULT_DB_PATH

SAMPLE_TITLE = "샘플 설교 원고 — 삶의 진정한 방향"
SAMPLE_CONTENT = (
    "사랑하는 성도 여러분, 오늘 우리는 본문 말씀을 통해 삶의 진정한 방향을 함께 고민해 보고자 합니다.\n\n"
    "우리가 매일 마주하는 수많은 선택의 순간 속에서, 무엇이 가장 본질적인 가치인지 묻는 것은 매우 중요합니다.\n\n"
    "세상의 기준은 빠르고 화려한 결과를 요구하지만, 말씀은 우리에게 깊고 단단한 뿌리를 내리라고 권면합니다.\n\n"
    "오늘 이 시간, 우리의 마음을 열고 주님의 음성에 귀 기울이는 복된 자리가 되기를 소망합니다."
)


def _now_iso() -> str:
    return datetime.now().astimezone().isoformat(timespec="seconds")


def _count_paragraphs(content: str) -> int:
    parts = [p.strip() for p in re.split(r"\r?\n\s*\r?\n+", content or "") if p.strip()]
    return max(1, len(parts))


class ScriptDatabase:
    """SQLite 기반 원고 및 수정 이력 저장소."""

    def __init__(self, db_path: str | None = None) -> None:
        self.db_path = resolve_db_path(db_path)
        db_dir = os.path.dirname(self.db_path)
        if db_dir:
            os.makedirs(db_dir, exist_ok=True)
        self.init_db()

    @contextmanager
    def _connect(self) -> Iterator[sqlite3.Connection]:
        conn = sqlite3.connect(self.db_path)
        conn.row_factory = sqlite3.Row
        conn.execute("PRAGMA foreign_keys = ON;")
        try:
            yield conn
            conn.commit()
        except Exception:
            conn.rollback()
            raise
        finally:
            conn.close()

    def init_db(self) -> None:
        with self._connect() as conn:
            conn.executescript(
                """
                CREATE TABLE IF NOT EXISTS scripts (
                    id INTEGER PRIMARY KEY AUTOINCREMENT,
                    title TEXT NOT NULL,
                    content TEXT NOT NULL,
                    created_at TEXT NOT NULL,
                    updated_at TEXT NOT NULL
                );

                CREATE TABLE IF NOT EXISTS script_revisions (
                    id INTEGER PRIMARY KEY AUTOINCREMENT,
                    script_id INTEGER NOT NULL,
                    title TEXT NOT NULL,
                    content TEXT NOT NULL,
                    note TEXT NOT NULL DEFAULT '',
                    saved_at TEXT NOT NULL,
                    FOREIGN KEY (script_id) REFERENCES scripts(id) ON DELETE CASCADE
                );
                """
            )
            count = conn.execute("SELECT COUNT(*) FROM scripts").fetchone()[0]
            if count == 0:
                now = _now_iso()
                cur = conn.execute(
                    "INSERT INTO scripts (title, content, created_at, updated_at) VALUES (?, ?, ?, ?)",
                    (SAMPLE_TITLE, SAMPLE_CONTENT, now, now),
                )
                script_id = cur.lastrowid
                conn.execute(
                    "INSERT INTO script_revisions (script_id, title, content, note, saved_at) VALUES (?, ?, ?, ?, ?)",
                    (script_id, SAMPLE_TITLE, SAMPLE_CONTENT, "기본 샘플 원고", now),
                )

    def list_scripts(self) -> list[dict[str, Any]]:
        with self._connect() as conn:
            rows = conn.execute(
                """
                SELECT
                    s.id,
                    s.title,
                    s.content,
                    s.created_at,
                    s.updated_at,
                    COUNT(r.id) AS revision_count
                FROM scripts s
                LEFT JOIN script_revisions r ON r.script_id = s.id
                GROUP BY s.id
                ORDER BY s.updated_at DESC, s.id DESC
                """
            ).fetchall()

        return [
            {
                "id": row["id"],
                "title": row["title"],
                "content": row["content"],
                "paragraph_count": _count_paragraphs(row["content"]),
                "revision_count": row["revision_count"],
                "created_at": row["created_at"],
                "updated_at": row["updated_at"],
            }
            for row in rows
        ]

    def get_script(self, script_id: int) -> dict[str, Any] | None:
        with self._connect() as conn:
            row = conn.execute(
                "SELECT id, title, content, created_at, updated_at FROM scripts WHERE id = ?",
                (script_id,),
            ).fetchone()
            if row is None:
                return None

            revisions = conn.execute(
                """
                SELECT id, script_id, title, content, note, saved_at
                FROM script_revisions
                WHERE script_id = ?
                ORDER BY id DESC
                """,
                (script_id,),
            ).fetchall()

        return {
            "id": row["id"],
            "title": row["title"],
            "content": row["content"],
            "paragraph_count": _count_paragraphs(row["content"]),
            "created_at": row["created_at"],
            "updated_at": row["updated_at"],
            "revisions": [dict(rev) for rev in revisions],
        }

    def create_script(self, title: str, content: str, note: str = "최초 저장") -> dict[str, Any]:
        clean_title = (title or "").strip() or "제목 없는 원고"
        clean_content = content or ""
        now = _now_iso()

        with self._connect() as conn:
            cur = conn.execute(
                "INSERT INTO scripts (title, content, created_at, updated_at) VALUES (?, ?, ?, ?)",
                (clean_title, clean_content, now, now),
            )
            script_id = cur.lastrowid
            conn.execute(
                "INSERT INTO script_revisions (script_id, title, content, note, saved_at) VALUES (?, ?, ?, ?, ?)",
                (script_id, clean_title, clean_content, note, now),
            )

        created = self.get_script(script_id)
        assert created is not None
        return created

    def update_script(
        self,
        script_id: int,
        title: str,
        content: str,
        note: str = "원고 수정",
    ) -> dict[str, Any] | None:
        clean_title = (title or "").strip() or "제목 없는 원고"
        clean_content = content or ""
        now = _now_iso()

        with self._connect() as conn:
            existing = conn.execute(
                "SELECT id, title, content FROM scripts WHERE id = ?",
                (script_id,),
            ).fetchone()
            if existing is None:
                return None

            conn.execute(
                "UPDATE scripts SET title = ?, content = ?, updated_at = ? WHERE id = ?",
                (clean_title, clean_content, now, script_id),
            )

            latest_rev = conn.execute(
                "SELECT title, content FROM script_revisions WHERE script_id = ? ORDER BY id DESC LIMIT 1",
                (script_id,),
            ).fetchone()

            # 내용이 실제로 변경된 경우에만 새 이력 추가
            if latest_rev is None or latest_rev["title"] != clean_title or latest_rev["content"] != clean_content:
                conn.execute(
                    "INSERT INTO script_revisions (script_id, title, content, note, saved_at) VALUES (?, ?, ?, ?, ?)",
                    (script_id, clean_title, clean_content, note, now),
                )

        return self.get_script(script_id)

    def delete_script(self, script_id: int) -> bool:
        with self._connect() as conn:
            cur = conn.execute("DELETE FROM scripts WHERE id = ?", (script_id,))
            return cur.rowcount > 0

    def restore_revision(self, script_id: int, rev_id: int) -> dict[str, Any] | None:
        with self._connect() as conn:
            rev = conn.execute(
                "SELECT id, title, content, saved_at FROM script_revisions WHERE id = ? AND script_id = ?",
                (rev_id, script_id),
            ).fetchone()
            if rev is None:
                return None

            now = _now_iso()
            conn.execute(
                "UPDATE scripts SET title = ?, content = ?, updated_at = ? WHERE id = ?",
                (rev["title"], rev["content"], now, script_id),
            )
            conn.execute(
                "INSERT INTO script_revisions (script_id, title, content, note, saved_at) VALUES (?, ?, ?, ?, ?)",
                (script_id, rev["title"], rev["content"], f"버전 #{rev['id']}에서 복원", now),
            )

        return self.get_script(script_id)

    def export_backup(self) -> dict[str, Any]:
        with self._connect() as conn:
            scripts = [dict(r) for r in conn.execute("SELECT * FROM scripts ORDER BY id ASC").fetchall()]
            revisions = [dict(r) for r in conn.execute("SELECT * FROM script_revisions ORDER BY id ASC").fetchall()]

        return {
            "app": "ezprompt",
            "version": 1,
            "exported_at": _now_iso(),
            "scripts": scripts,
            "revisions": revisions,
        }

    def import_backup(self, backup: dict[str, Any]) -> dict[str, int]:
        if not isinstance(backup, dict) or not isinstance(backup.get("scripts"), list):
            raise ValueError("올바른 ezprompt 백업 파일 형식이 아닙니다.")

        revisions_by_old_id: dict[int, list[dict[str, Any]]] = {}
        for rev in backup.get("revisions", []):
            if isinstance(rev, dict) and "script_id" in rev:
                revisions_by_old_id.setdefault(int(rev["script_id"]), []).append(rev)

        imported_scripts = 0
        imported_revisions = 0

        with self._connect() as conn:
            for item in backup["scripts"]:
                if not isinstance(item, dict) or "content" not in item:
                    continue
                now = _now_iso()
                title = str(item.get("title") or "복원된 원고").strip()
                content = str(item.get("content") or "")
                created_at = str(item.get("created_at") or now)
                updated_at = str(item.get("updated_at") or now)

                cur = conn.execute(
                    "INSERT INTO scripts (title, content, created_at, updated_at) VALUES (?, ?, ?, ?)",
                    (title, content, created_at, updated_at),
                )
                new_script_id = cur.lastrowid
                imported_scripts += 1

                old_id = item.get("id")
                old_revs = revisions_by_old_id.get(int(old_id), []) if old_id is not None else []

                if old_revs:
                    for rev in old_revs:
                        conn.execute(
                            "INSERT INTO script_revisions (script_id, title, content, note, saved_at) VALUES (?, ?, ?, ?, ?)",
                            (
                                new_script_id,
                                str(rev.get("title") or title),
                                str(rev.get("content") or content),
                                str(rev.get("note") or "백업 복원"),
                                str(rev.get("saved_at") or now),
                            ),
                        )
                        imported_revisions += 1
                else:
                    conn.execute(
                        "INSERT INTO script_revisions (script_id, title, content, note, saved_at) VALUES (?, ?, ?, ?, ?)",
                        (new_script_id, title, content, "백업 복원", now),
                    )
                    imported_revisions += 1

        return {
            "imported_scripts": imported_scripts,
            "imported_revisions": imported_revisions,
        }
