# notion-clone

[![CI](https://github.com/pcw7/notion-clone/actions/workflows/ci.yml/badge.svg)](https://github.com/pcw7/notion-clone/actions/workflows/ci.yml)

노션과 같은 기능을 하는 웹 애플리케이션입니다. **Next.js + TypeScript**로 만들고, 실시간 협업은 **Yjs(CRDT)**로 합니다.
노션 기능 278개를 조사해 약 240개를 구현했습니다. 나머지는 SAML · 외부 서비스 동기화 · 모바일 앱처럼 만들지 않기로 한 것입니다.

**블록 편집**

<img src="docs/media/demo-editor.gif" alt="블록 편집 — 제목을 쓰고 / 메뉴로 제목 · 할 일 · 콜아웃을 넣고 서식을 거는 모습" width="100%">

**데이터베이스 뷰** — 표 · 보드 · 캘린더 · 지도 · 대시보드

<img src="docs/media/demo-database.gif" alt="데이터베이스 — 표에서 보드 · 캘린더 · 지도 · 대시보드로 뷰를 바꾸는 모습" width="100%">

**본문 안의 데이터베이스** — 글을 쓰던 페이지에서 표 · 보드 · 캘린더 · 타임라인을 바로 고칩니다

<img src="docs/media/demo-inline-database.gif" alt="본문 안의 데이터베이스 — 표의 칸을 고치고, 보드의 카드를 옮기고, 캘린더 카드에서 속성을 고치고, 타임라인을 페이지 폭 전체로 넓힌 뒤 행을 옆에 여는 모습" width="100%">

**실시간 동시 편집**

<img src="docs/media/demo-collab.gif" alt="두 사람이 같은 페이지를 동시에 고치는 모습 — 왼쪽과 오른쪽 창" width="100%">

<sub>영상 속 워크스페이스 · 사람 · 작업은 예시입니다.</sub>

---

## 주요 기능

| 영역 | 무엇이 되나 |
|---|---|
| **편집** | 블록 25종(코드 · 수식 · 표 · 컬럼 · 파일 · 비디오 · 임베드 · 동기화 블록 · AI 블록 …) · `/` 메뉴 · 마크다운 단축키 · 서식 툴바 · `@` 멘션(사람 · 그룹 · 페이지 · 데이터베이스 · 날짜 · 리마인더) · 제안 모드 · 버전 기록(바뀐 곳 표시) · 단순 표를 데이터베이스로 바꾸기 |
| **협업** | 실시간 동시 편집 · 접속자 표시 · 코멘트(서식 · 링크 · 멘션) · 인박스 · 페이지 알림 · 업데이트 패널 · 알림 메일(묶어서 한 통 · 읽으면 보내지 않음) · 남이 바꾼 칸 · 사이드바 · 제목 · 잠금이 새로고침 없이 따라온다 |
| **데이터베이스** | 표 · 목록 · 보드 · 갤러리 · 캘린더 · 타임라인 · 차트 · 지도 · 대시보드 · 폼 · 모든 속성 타입 · 수식(자동완성) · 관계형 · 롤업 · 하위 항목 · 필터 그룹 · 열 고정 · 카드에서 속성 바로 고치기 |
| **본문 안의 데이터베이스** | 글 사이에 놓은 표 · 목록 · 보드 · 갤러리 · 캘린더 · 타임라인 · 차트 · 지도를 그 자리에서 고친다 · 뷰 탭 · 필터 · 정렬 · 그룹 · 행은 옆 창으로 열기 · 페이지 폭 전체로 펴기 |
| **자동화** | 버튼 · 데이터베이스 자동화(행 추가 · 값이 바뀔 때 · 정한 시각마다 — 값 바꾸기 · 행 추가 · 웹훅 · 알림 · 값에 수식 쓰기) · 반복 템플릿 · 리마인더 |
| **공유 · 관리** | 페이지 단위 권한 · 팀 공간 · 게스트 · 접근 요청 · 페이지 잠금 · 웹 게시 · 공개 폼 · 관리 역할 · 페이지 · 워크스페이스 분석 · 관리자 콘텐츠 검색 |
| **검색 · 파일** | 한국어 검색(제목 · 본문 · 데이터베이스의 속성 값) · 커맨드 팔레트 · Markdown/CSV 가져오기 · Markdown/HTML/PDF/CSV 내보내기 · 워크스페이스 통째로 ZIP |
| **AI** | 빈 줄에서 묻기 · 고른 글 고치기 · 번역 · AI 블록 · 워크스페이스를 근거로 답하는 채팅(블록 단위 출처 · PDF · 그림 · Office 파일 넣기) · 속성 자동 채우기 · AI 로 데이터베이스 만들기 · 조사(Research) · 스킬 — 기본은 꺼져 있고, 부르기 전에 한도를 확인해 넘으면 멈춘다 |
| **공개 API · 연동** | 노션 API(`2025-09-03`) 호환 `/v1` — 공식 SDK(`@notionhq/client`)로 동작 · 웹훅(HMAC 서명) · 개인 토큰(읽기 전용도) · **MCP 서버**(`/mcp` — Claude · Cursor 같은 AI 에이전트가 토큰으로 읽고 쓴다) · 문서는 `/developers` |
| **오프라인** | 내려받은 페이지 · 데이터베이스를 네트워크 없이 열고 고치기 · 즐겨찾기 · 최근 페이지 자동 내려받기 · 다시 연결되면 자동 동기화 |
| **계정** | 이메일 코드 로그인 · 패스키 · 2단계 인증 · 계정당 이메일 여러 개 · 기기 목록과 원격 로그아웃 · 다중 계정 · 언어와 지역(시간대 · 주 시작 요일) · 요금제 · 어두운 테마 |

---

## 스택

| 영역 | 사용 |
|---|---|
| 앱 | Next.js 16 (App Router) · React 19 · TypeScript · Tailwind CSS v4 |
| 에디터 | ProseMirror (`@tiptap/pm`) · KaTeX · highlight.js |
| 협업 | Yjs · y-prosemirror · Hocuspocus(자체 호스팅) |
| 데이터 | PostgreSQL 16 + pg_bigm(한국어 검색) · Valkey |
| 파일 | 로컬 디스크(기본) 또는 S3 호환 저장소(Cloudflare R2 · SeaweedFS) |
| 지도 | Leaflet · OpenStreetMap |
| AI | OpenAI 호환 연결부 하나 — 기본 Groq, 주소 · 키 · 모델만 바꿔 OpenRouter · Gemini |

무료 라이선스(MIT · BSD · Apache-2.0 · ISC · PostgreSQL License, 빌드 도구는 MPL-2.0 까지)만 씁니다. AI 는 외부 서비스의 **무료 등급만** 씁니다(카드를 등록하지 않아 돈이 나갈 길이 없습니다).

---

## 시작하기

Node.js 24.7 이상이 필요합니다. Windows에서는 WSL2 Ubuntu 안의 Docker Engine을 씁니다([CLAUDE.md](CLAUDE.md)).

```bash
npm install
cp .env.example .env   # AUTH_SECRET 을 채운다

npm run db:up          # Postgres + Valkey
npm run db:migrate
```

아래 셋은 계속 떠 있는 서버라 터미널을 하나씩 씁니다. 페이지 본문을 고치려면 협업 서버가 있어야 합니다.

```bash
npm run dev            # http://localhost:3000
npm run collab         # 협업 서버
npm run worker         # 스케줄러 — 리마인더 · 자동화 · 정리
```

로그인 코드는 메일 대신 `npm run dev` 터미널에 찍힙니다.

AI 를 쓰려면 `.env` 의 `AI_API_KEY` 에 무료 키(예: [Groq](https://console.groq.com/keys))를 넣고, 앱의 설정 → AI 에서 워크스페이스 소유자가 켭니다.
공개 API 는 설정 → 내 계정 → API 토큰에서 만든 `ntn_` 토큰으로 부릅니다. MCP 클라이언트는 같은 토큰으로 `http://localhost:3000/mcp` 에 붙습니다.
파일을 S3 호환 저장소에 두려면 `.env` 의 `FILE_STORAGE_DRIVER=s3` 와 `S3_*` 다섯 칸을 채웁니다.

```bash
npm run check          # 타입 · 린트 · 라이선스 · 테스트
npm run build && npm run e2e   # 실제 브라우저(Chrome · Edge)로 화면 검증 — DB 가 떠 있어야 한다
```

---

## 문서

| 문서 | 내용 |
|---|---|
| [기능 명세서](docs/notion-feature-research.md) | 기능 인벤토리 · 로드맵 · 스택 선택 근거 |
| [데이터 모델](docs/research/00-canonical-data-model.md) | 스키마의 정본 |
| [도메인 상세](docs/research/) | 블록 에디터 · 데이터베이스 · 권한 · 협업 · 검색 등 |
