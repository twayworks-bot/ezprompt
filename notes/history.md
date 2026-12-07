# 개발 히스토리 (History)

## [2026-12-07 22:22] 개발 계획 수립 (초기 요구사항)
- **요청 요약**: 14~15m 거리의 70인치 FullHD TV 송출용 설교/강연 발표자 전용 프롬프트 웹앱(`ezprompt`) 개발 계획 수립.
- **주요 내용**:
  - 50~150pt 폰트 크기, -5%~+10% 자간, 100%~200% 행간, 50~80% 하단 투명도, 검정/다크그레이 배경 + 순백색/연노란색 글씨 지원
  - 빈 줄(엔터 2번) 기준 자동 문단 파싱
  - 2단락 반복 오버랩 슬라이드 모드(기본) 및 연속 스크롤 모드 지원
  - 무선 클리커 HID 키보드 단축키 및 듀얼 디스플레이(`BroadcastChannel API`) 실시간 동기화 아키텍처 설계
- **관련 문서**:
  - 계획서: `notes/plan_202612072222.md`
  - 요구사항 기록: `notes/req_202612072222.md`
  - 산출물 기록: `notes/result_202612072222.md`

## [2026-12-07 22:24] ezprompt 웹앱 v1.0 구현 완료
- **구현 요약**:
  - `run_server.py`, `index.html`, `css/style.css`, `js/` 모듈 7개 구현 완료.
  - 듀얼 화면(`BroadcastChannel`) 실시간 동기화, 2단락 오버랩 슬라이드, 연속 스크롤(수동+자동 스크롤), 무선 클리커 단축키, 블랙 스크린 구현.
- **검증**:
  - `python -m py_compile run_server.py` 통과
  - 로컬 HTTP 서버 기동 후 전체 9개 정적 리소스(`200 OK`, UTF-8 MIME) 서빙 확인
  - Node.js로 `js/parser.js` 문단 분리 및 HTML 이스케이프 검증 통과
- **관련 문서**:
  - 요구사항 기록: `notes/req_202612072224.md`
  - 산출물 기록: `notes/result_202612072224.md`

## [2026-12-07 22:35] SQLite 원고 관리 · 백업 · 다운로드 · 복원 기능 추가
- **구현 요약**:
  - `db.py` 추가: SQLite(`data/ezprompt.db`) 기반 `scripts` 및 `script_revisions` 테이블 구현.
  - `run_server.py` 확장: `/api/scripts` CRUD, `/api/scripts/<id>/restore/<rev_id>`, `/api/scripts/<id>/download`, `/api/backup`, `/api/restore-backup` REST API 추가.
  - `js/api.js`, `js/controller.js`, `index.html`, `css/style.css` 확장: 원고 제목 관리, 바로 수정·저장, 원고 관리/이력 복원 모달, 개별 `.txt` 다운로드, 전체 `.json` 백업 및 복원 UI 구현.
- **검증**:
  - `python -m py_compile db.py run_server.py` 통과
  - 전체 SQLite API E2E 테스트(생성→수정→이력 복원→다운로드→백업→삭제→백업 복원) 통과 (`SQLITE_API_E2E_VERIFIED`)
- **관련 문서**:
  - 요구사항 기록: `notes/req_202612072235.md`
  - 계획서: `notes/plan_202612072235.md`
  - 산출물 기록: `notes/result_202612072235.md`

## [2026-12-07 22:41] Subpath Prefix(`DEFAULT_PREFIX`) & Docker 컨테이너화 구현
- **구현 요약**:
  - `main.py` (FastAPI ASGI 앱) 신설: `DEFAULT_PREFIX`(기본 `/ezprompt`) 기반 API/정적 리소스/HTML 서빙 및 `/api/status` 헬스체크 구현.
  - `db.py` 수정: `DB_PATH` / `EZPROMPT_DB_PATH` 환경변수 기반 Persistent Volume 경로 연동 지원.
  - `js/api.js`, `js/controller.js`, `run_server.py` 수정: `window.__APP_PREFIX__` 및 `<base href>` 기반 Subpath Prefix 동적 연동.
  - `Dockerfile`, `requirements.txt`, `.dockerignore` 생성: 포트 `5000`, `VOLUME ["/app/data"]`, `HEALTHCHECK`, `uvicorn main:app` CMD 적용.
- **검증**:
  - `python -m py_compile db.py main.py run_server.py` 통과
  - `DB_PATH` 환경변수 및 `/ezprompt` Subpath Prefix 서빙/API/HTML 주입 검증 통과 (`PREFIX_AND_DB_PATH_VERIFIED`)
- **관련 문서**:
  - 요구사항 기록: `notes/req_202612072241.md`
  - 계획서: `notes/plan_202612072241.md`
  - 산출물 기록: `notes/result_202612072241.md`

## [2026-12-07 22:44] .gitignore 및 .dockerignore 업데이트
- **구현 요약**:
  - `.gitignore` 생성 및 `.dockerignore` 업데이트: 로컬 DB(`data/`, `*.db*`), 백업 파일(`ezprompt_backup_*.json`), 환경변수(`.env*`), 인증서(`*.pem`, `*.key`), Python 캐시/가상환경, 로그, IDE/OS 파일 제외.
- **관련 문서**:
  - 요구사항 기록: `notes/req_202612072244.md`
  - 계획 기록: `notes/plan_202612072244.md`
  - 산출물 기록: `notes/result_202612072244.md`
