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


## [2026-12-12 15:47] 실시간 음성 추적 하이브리드 프롬프터 (로컬 STT + Gemini API) 구현 완료
- **요청 요약**: 발표자 발화에 따라 현재 위치·다음 단락을 자동 추적·하이라이트·스크롤하는 하이브리드 기능(1단계 로컬 STT + 2단계 Gemini Flash 재동기화) 단계적 구현 및 검증. 추적 상태 표시는 컨트롤 창 전용(송출 창 제외).
- **주요 구현**:
  - `js/parser.js`: 문장(구) 분할(`splitParagraphSegments`, `splitSentences`) 및 하이라이트용 HTML 래핑(`formatParagraphSentencesHtml`) 추가.
  - `js/matcher.js` (신규): 한국어 정규화 + 음절 2-gram 포함률/Dice 퍼지 매칭, 전진 가중치 탐색, 진행률(70~80%) 선제 전환 판정.
  - `js/voice.js` (신규): Web Speech API 래퍼(자동 재시작), 마이크 레벨 미터, 상태 머신(`OFF`, `TRACKING`, `ADLIB_HOLD`, `RESYNCING`, `MANUAL_PAUSED`, `ERROR`), Gemini 재동기화 쿨다운 연동.
  - `js/stage.js`: `scroll` 모드 DOM 재사용(인플레이스 업데이트) 및 `VOICE_HIGHLIGHT` 수신 지원, 수동 클리커 조작 시 `source: 'manual'` 전송. 추적 상태 배지 미노출 유지.
  - `js/controller.js`, `js/store.js`, `index.html`, `css/style.css`: 컨트롤 창 전용 음성 추적 제어 패널(상태 배지, 레벨 미터, 인식 텍스트, 임계치/홀드 설정, 재개 버튼) 및 문장 하이라이트 스타일 추가.
  - `main.py`, `js/api.js`: `.env` 자동 로더(`GEMINI_API_KEY`, `GEMINI_MODEL_NAME`, `GEMINI_API_MAX_TOKENS`), `GET /api/voice/status`, `POST /api/voice/resync` 프록시 엔드포인트 구현.
- **검증**:
  - 1단계(Node.js): `PHASE1_VERIFIED` (문장 분할, 순차 매칭, 조사/어미 변형 퍼지 매칭, 80% 선제 전환, 무관 발화 차단, 애드리브 홀드/수동 오버라이드)
  - 2단계(Python): `PY_COMPILE_OK`, `VOICE_STATUS`(.env 로드 및 API 키 미노출 확인), `VALIDATION_400_OK`, 실제 Gemini API 호출(`LIVE_RESYNC_JUMP` → 3번 단락 confidence 0.98, `LIVE_RESYNC_ADLIB` → `null` confidence 0.1)
  - 하이브리드 통합(Node.js): `HYBRID_FLOW_VERIFIED` (`TRACKING → ADLIB_HOLD → RESYNCING → TRACKING → MANUAL_PAUSED → TRACKING`)
- **관련 문서**:
  - 계획서: `notes/plan_202612121547.md`
  - 요구사항 기록: `notes/req_202612121547.md`
  - 산출물 기록: `notes/result_202612121547.md`


## [2026-12-12 18:30] 루트(`/`) 접속 시 Subpath(`DEFAULT_PREFIX`) 자동 리다이렉트 추가
- **요청 요약**: `GET /` 접속 시 `404 Not Found` 대신 `DEFAULT_PREFIX`(예: `/ezprompt/`)로 자동 전환.
- **구현**: [main.py](file:///C:/Dev/python/ezprompt/main.py)에 `if DEFAULT_PREFIX:` 조건으로 `GET /` → `RedirectResponse(url=f"{DEFAULT_PREFIX}/", status_code=307)` 라우트 추가.
- **검증**: `python -m py_compile main.py` 및 `STATUS: 307 LOCATION: /ezprompt/` 확인.
- **관련 문서**: `notes/plan_202612121830.md`, `notes/req_202612121830.md`, `notes/result_202612121830.md`


## [2026-12-12 18:35] 전체 단락 목록 일치율(%) 배지 및 검색 거리 슬라이더 추가
- **요청 요약**: 현재 발화와 유사한 문장의 일치율(%)을 `"전체 단락 목록"` 오른편에 현재+N단락(기본 5단락)까지만 표시하고 좌측 슬라이더로 거리 조절.
- **구현**:
  - `js/matcher.js`: `scoreParagraphRange()` 추가
  - `js/voice.js`: `onMatchScores`, `emitMatchScores()` 추가
  - `js/store.js`, `index.html`, `css/style.css`, `js/controller.js`: `voiceLookaheadRange`(1~15, 기본 5) 슬라이더 및 `.para-item-score` 배지(색상 3단계) 연동
- **검증**: Node.js 테스트 통과 (`LOOKAHEAD_SCORES_VERIFIED`)
- **관련 문서**: `notes/plan_202612121835.md`, `notes/req_202612121835.md`, `notes/result_202612121835.md`


## [2026-12-12 19:01] 전체 단락 목록 일치율 오버레이 UI 개선
- **요청 요약**: 음성 추적 실행 시 현재 단락~검색 거리 내 단락 블럭에 일치율을 오버레이로 노출하여 인식률 분석 지원.
- **구현**: `css/style.css`, `index.html`, `js/controller.js` 수정 (우측 상단 반투명 오버레이 배지, 하단 게이지 바, 검색 범위 우측 테두리 및 헤더 범위 배지, 매칭 문장/진행률 툴팁).
- **검증**: `JS_SYNTAX_OK`
- **관련 문서**: `notes/plan_202612121901.md`, `notes/req_202612121901.md`, `notes/result_202612121901.md`


## [2026-12-12 19:03] 긴급 수정: 단락 목록(`.para-item`) 높이 축소 버그 해결
- **원인**: `.para-item`에 `overflow: hidden`을 추가하면서 세로 flex 컨테이너(`.para-list`)의 기본 `flex-shrink: 1`과 맞물려 각 단락 블럭의 높이가 축소됨.
- **수정**: [css/style.css](file:///C:/Dev/python/ezprompt/css/style.css)의 `.para-item`에 `flex-shrink: 0;` 추가하여 단락 본문 전체가 항상 원래 높이로 표시되도록 복원.


## [2026-12-12 19:07] 음성 추적 연속 스크롤 자동 전환 및 중앙 고정 스크롤 개선
- **요청 요약**: 음성 추적 시작 시 연속 스크롤 모드로 자동 전환하고, 찾은 문장이 항상 화면 중앙에 부드럽게 스크롤되도록 개선.
- **구현**: `js/controller.js`, `js/voice.js`, `js/stage.js`, `css/style.css` 수정 (자동 모드 전환, 강제 점프 방지, `rAF` 감쇠 중앙 고정 스크롤, `±32px` 불감대, 상하 패딩 `38vh/48vh`).
- **검증**: `JS_SYNTAX_OK`, `SCROLL_MODE_FLOW_VERIFIED`.
- **관련 문서**: `notes/plan_202612121907.md`, `notes/req_202612121907.md`, `notes/result_202612121907.md`


## [2026-12-12 19:14] 발화 시작 후 스크롤 개시 및 상단 2~3번째 줄 정렬 조정
- **요청 요약**: 발화 전 선스크롤 제거, 스크롤 속도 완화, 현재 읽는 문장 기준 위치를 상단 2~3번째 줄(`22%`)로 조정.
- **구현**: `js/stage.js`, `css/style.css` 수정 (`render()` 선스크롤 제거, `0.22` 목표 오프셋, 최대 속도 `280 px/s`, 패딩 `14vh 6vw 62vh`).
- **검증**: `STAGE_JS_OK`.
- **관련 문서**: `notes/plan_202612121914.md`, `notes/req_202612121914.md`, `notes/result_202612121914.md`


## [2026-12-12 19:24] 송출 창 초기 열림 시 컨트롤 활성 단락 즉시 동기화 수정
- **요청 요약**: 새 송출 창이 첫 단락이 아니라 컨트롤 창에서 지정한 현재 활성 단락으로 즉시 열리도록 수정.
- **구현**: `js/controller.js`(`saveStateToStorage` + `index` 쿼리 전달), `js/stage.js`(URL `index` 반영 + 초기 로드/`SYNC_STATE`/모드 전환 시 `scrollToActiveParagraph(false)` 즉시 정렬).
- **검증**: `JS_SYNTAX_OK`.
- **관련 문서**: `notes/plan_202612121924.md`, `notes/req_202612121924.md`, `notes/result_202612121924.md`


## [2026-12-12 19:38] 음성 인식 지연 원인 분석 및 반응성 개선
- **요청 요약**: 음성 추적 시작 시 인식/TEXT 전환 지연 문제 검토 및 개선.
- **구현**: `js/voice.js`(interim 우선 매칭, final+interim 동시 처리, 단락 전환 시 버퍼 정리, 레벨 미터 400ms 지연 시작, 첫 인식 시간 표시), `js/matcher.js`(containment 비중 상향, `minScore 0.36`, `lookAhead` 확대), `js/controller.js`(하이라이트 클래스 토글 경량화).
- **검증**: `PHASE1_VERIFIED`, `LOOKAHEAD_SCORES_VERIFIED`, `LATENCY_FIX_VERIFIED`.
- **관련 문서**: `notes/plan_202612121938.md`, `notes/req_202612121938.md`, `notes/result_202612121938.md`


## [2026-12-12 19:47] 컨트롤 화면 전체 단락 목록 활성 단락 중앙 상단(`35%`) 정렬 수정
- **요청 요약**: 활성 단락이 항상 `"전체 단락 목록"` 중간 약간 위(2~3번째/중간)에 노출되도록 스크롤 조정.
- **구현**: `js/controller.js`의 `renderParagraphList()`에서 `scrollIntoView({ block: 'nearest' })` → `elParaList.scrollTo({ top, behavior: 'smooth' })` (`listHeight * 0.35` 기준).
- **검증**: `CTRL_JS_OK`.
- **관련 문서**: `notes/plan_202612121947.md`, `notes/req_202612121947.md`, `notes/result_202612121947.md`


## [2026-12-12 19:49] 수정: 전체 단락 목록 활성 단락 뷰포트 기준 중앙 정렬(`getBoundingClientRect`)
- **원인**: `#ctrl-para-list`가 `position: relative`가 아니어서 `activeEl.offsetTop`이 상위 컨테이너(페이지) 기준으로 계산되어 스크롤이 어긋남.
- **수정**: [controller.js](file:///C:/Dev/python/ezprompt/js/controller.js)에서 `getBoundingClientRect()` 기준으로 `#ctrl-para-list` 보이는 뷰포트 높이(`clientHeight`)의 `45%` 중앙 위치에 정확히 정렬되도록 수정.
- **검증**: `CTRL_JS_OK`.


## [2026-12-12 23:10] 무인식 워치독·STT 진단 지표 추가 및 오디오 테스트 도구 점검
- **요청 요약**: 컨트롤 창 전용 무인식 워치독 경고/STT 진단 지표 추가 및 유튜브(`F5vQShSEndE`) 앞 3분 오디오 추출·STT 테스트.
- **구현**: `js/voice.js`, `index.html`, `css/style.css`, `js/controller.js` 수정.
- **검증**: `WATCHDOG_DIAG_VERIFIED`.
- **도구 점검**: `yt-dlp`, `ffmpeg`, `faster-whisper`, `whisper` 미설치로 원본 추출 불가(`google.genai`는 설치됨).
- **관련 문서**: `notes/plan_202612122310.md`, `notes/req_202612122310.md`, `notes/result_202612122310.md`

- **추가 검증 완료**: `C:\Project\work`의 `yt-dlp.exe` 업데이트(`2026.12.06`) 및 `ffmpeg.exe`/`ffprobe.exe`로 `F5vQShSEndE` 앞 3분 추출·분석 완료 (`mean_volume -26.0 dB`, `max_volume -2.5 dB`, 무음 구간 37회). `gemini-3-flash-preview` STT 전사 매우 우수(`13.87초`). 직결(라인인/루프백) 테스트 우선 권장.