# notion-clone

노션과 같은 기능을 하는 웹 애플리케이션. TypeScript + Next.js.

기획은 [`docs/notion-feature-research.md`](docs/notion-feature-research.md)에 끝나 있다. 기능 278개, MVP 65개, Phase 0~3.

@AGENTS.md

> ⚠ **Next.js 16이다.** `AGENTS.md`가 경고하듯 API·규약·파일 구조가 이전 버전과 다르다.
> Next.js 코드를 쓰기 전에 `node_modules/next/dist/docs/` 의 해당 가이드를 먼저 읽는다.
> `AGENTS.md` 블록은 `next dev`가 다시 써넣으므로 커밋해 둔다.

---

## 문서 계층 (충돌 시 위가 이긴다)

| 순위 | 문서 | 역할 |
|---|---|---|
| 1 | [`docs/research/00-canonical-data-model.md`](docs/research/00-canonical-data-model.md) | **스키마 정본.** 테이블 73개. 도메인 문서와 다르면 이쪽이 맞다 |
| 2 | [`docs/research/00-feature-ownership.md`](docs/research/00-feature-ownership.md) | F-ID 인벤토리 · 확정 난이도/우선순위 · MVP 목록 |
| 3 | [`docs/notion-feature-research.md`](docs/notion-feature-research.md) | 마스터 의사결정 문서 (로드맵 · 스택 · 리스크) |
| 4 | `docs/research/01~17-*.md` | 도메인 상세 명세. **판결 이후 소급 수정하지 않았으므로 폐기된 스키마가 남아 있다** (마스터 문서 부록 A 참조) |

`docs/research/_canon/`에 판결문 4건, `_critique/`에 커버리지 비평이 있다.

**[`docs/HANDOFF.md`](docs/HANDOFF.md)** — 지금 어디까지 왔고 다음에 뭘 하는가. 세션을 이어받을 때 CLAUDE.md 다음으로 읽는다.

---

## 절대 제약

### 1. 무료 라이브러리만 쓴다

허용: **MIT · BSD(2/3-Clause) · Apache-2.0 · ISC · PostgreSQL License · MPL-2.0**(빌드 도구 한정)

금지: **AGPL · SSPL · RSAL · BUSL · 상용 유료 라이선스 · 유료 SaaS 의존**

- CI가 `npm run check:licenses`로 자동 검사한다. 위반 시 빌드 실패.
- 새 의존성 추가 시 라이선스를 먼저 확인한다. 판단이 애매하면 추가하지 않는다.
- 확정된 회피 목록:
  - **Redis → Valkey (BSD-3)**. Redis는 2024년부터 RSALv2/SSPL, 8.0부터 AGPLv3 추가. 우리 용도로는 걸리지 않지만 판단 자체를 없앤다.
  - **MinIO 사용 금지.** AGPLv3인 데다 2026-04-25 리포지토리 아카이브(개발 중단). 자체 호스팅이 필요하면 SeaweedFS(Apache-2.0), 기본은 Cloudflare R2.
  - **Tiptap Cloud 사용 안 함.** 에디터 라이브러리는 MIT라 문제없다. 협업 서버는 Hocuspocus(MIT) 자체 호스팅.
  - **Tiptap Tracked Changes(유료) 사용 안 함.** 제안 편집은 판결 U-2대로 Y.Doc 안의 자체 mark 3종으로 구현한다.
  - **AI 공급자 — 외부 서비스의 무료 등급만 쓴다(2026-11-17 사용자와 정한 예외).** 카드를 등록하지 않아 돈이 나갈 길이 없고, OpenAI 호환
    연결부 하나로 갈아 끼울 수 있게 만든다(기본 Groq · OpenRouter · Gemini 는 설정만 바꿔). 유료 등급 · 선불 충전은 여전히 금지 —
    정본 §3.10 [보강 AI-1].
  - **컨테이너 런타임은 WSL2 Ubuntu 안의 Docker Engine (`docker.io`, Apache-2.0).** Docker Desktop은 개인·교육·비영리 OSS·소규모 사업자(250명 미만 AND 연매출 $10M 미만)만 무료인 **조건부** 무료다. Rancher Desktop(Apache-2.0)을 먼저 시도했으나 이 환경에서 Windows↔WSL 브리지가 깨져 포기했다(아래 "알려진 문제"). Ubuntu 안에 직접 설치하면 그 브리지 자체를 안 거친다.

### 2. LLM 토큰은 하드 캡 — 초과 시 자동 결제 없이 차단한다

Phase 2의 AI 기능(F-10-*)은 **fail-closed**로 만든다.

- 워크스페이스별 크레딧 한도를 DB에 두고, **호출 전에 잔량을 확인**한다. 부족하면 요청을 거부한다.
- 한도 초과 시 **자동 충전·자동 결제·초과 과금을 하지 않는다.** 사용자에게 "한도 도달"을 보여주고 멈춘다.
- 초과분을 나중에 청구하는 설계(post-paid overage)도 금지한다.
- 스트리밍 중 한도를 넘으면 **스트림을 중단**하고 부분 응답을 저장한다.
- 이 게이트(F-10-12)는 AI 기능 첫 커밋과 **반드시 동시에** 들어간다. "나중에 붙인다"는 금지.

### 3. 스키마는 정본을 따른다

`00-canonical-data-model.md`가 이미 판결한 사안을 다시 판단하지 않는다. 바꿔야 한다고 판단되면 **정본 문서를 먼저 고치고** 판결 근거를 남긴다.

특히 되돌리기 비싼 4가지:
- 본문 순서의 정본은 Y.Doc, `block.order_key`는 파생 (판결 X-1)
- DB 행은 `block` 테이블의 행이다. `row_page` 같은 별도 엔티티를 만들지 않는다 (C-3)
- 셀 값은 EAV (`page_property_value`), relation은 `relation_edge` 별도 테이블 (C-2)
- `lifecycle`은 `type='page'` 블록만의 축 (X-3)

---

## 스택

```
Next.js(App Router) + TypeScript + Tiptap(ProseMirror) + Yjs + TanStack + Radix
        │
        └── PostgreSQL 16(+pg_bigm) · Valkey · S3 호환(R2)
```

전체 근거는 마스터 문서 §6.

---

## 개발

런타임: **WSL2 Ubuntu 안의 Docker Engine**. Windows 쪽에는 docker를 설치하지 않는다.

```bash
# 최초 1회 — WSL2 + Ubuntu + Docker Engine
wsl --install                                            # 관리자 PowerShell, 이후 재부팅
wsl -d Ubuntu -u root -- apt-get update
wsl -d Ubuntu -u root -- apt-get install -y docker.io docker-compose-v2
wsl -d Ubuntu -u root -- systemctl enable --now docker
wsl -d Ubuntu -u root -- usermod -aG docker $USER

# 이후
npm install
cp .env.example .env    # AUTH_SECRET 은 직접 생성해 채운다

npm run db:up           # postgres(pg_bigm) + valkey 기동
npm run db:verify       # 확장 · collation · 한국어 2-gram · valkey 확인
npm run dev             # http://localhost:3000

npm run db:migrate      # 미적용 마이그레이션 실행
npm run db:migrate:status
npm run db:verify:schema # 스키마가 정본대로인지 + 불변식이 실제로 거부하는지
npm run plan:set -- <workspaceId> <free|plus|business|enterprise>  # 요금제 바꾸기(운영자 — 결제 연동 없음)
npm run ai:grant -- <workspaceId> <responses> [--days=N] [--reason=…]  # AI 응답 보충(AI-1 — 운영자 · 서버 셸에서만 · 결제 없음 · 요금제 몫 다음에 쓴다 · 멱등 아님 — 남은 수를 찍는다)
npm run workspace:restore -- <workspaceId>  # 지운 워크스페이스 되살리기(AD-1 — 운영자 · 서버 셸에서만 · deleted_at 을 비운다 · 몇 번 돌려도 같다)
npm run moderation -- list   # 신고 케이스 · 테이크다운 · 기각 · 복구 · 워크스페이스 게시 차단(block-publishing · unblock-publishing)(운영자 — 서버 셸에서만 · HTTP 로 열지 않는다)
npm run search:reindex -- [workspaceId]  # 검색 색인을 행에서 다시 쓴다 — 마이그레이션 0012 의 백필 · 색인 규칙이 바뀐 뒤(운영자 — 서버 셸에서만 · 몇 번 돌려도 같다)
npm run worker          # 공용 스케줄러 워커(버전 GC 등 "시각이 되면 실행") — 앱 · 협업 서버 옆에 따로 띄운다

npm run check           # typecheck + lint + license
npm run check:bundle    # 경로마다 처음 받는 JS(gzip)가 예산 안인가 — build 먼저(CI 는 빌드 바로 뒤에 돈다)
npm run build           # 앞의 prebuild 가 .next/cache/turbopack 이 10GB(TURBO_CACHE_MAX_GB · 0 이면 끔)를 넘으면 그 폴더만 지운다 — e2e:full 의 복사본 빌드도 같다
npm run e2e             # 실제 브라우저(Edge·Chrome 헤드리스)로 에디터 검증. build · db:up 먼저 — 절은 scripts/e2e/sections/*.mjs 하나씩 · 차례는 scripts/e2e/order.json
npm run e2e:affected    # 바꾼 파일이 닿는 e2e 게이트를 골라 E2E_ONLY 를 만든다(-- --run 이면 바로 돈다) — 전체 판은 4조각마다 · 트랙 끝에
npm run e2e:full        # 전체 판을 머지된 main 의 복사본(worktree)에서 — 셋으로 나눠 동시에(-- --shards=1 이면 한 줄로) · 따로 DB · 포트 3200 대 · 그동안 다음 조각을 한다(-- --ref=<커밋>)
npm run e2e:full -- --only="<게이트>"  # 복사본의 마지막 빌드 · DB 그대로 그 게이트만 — 전체 판에서만 떨어진 것을 같은 환경으로 다시 볼 때
npm run db:reset        # 볼륨 삭제 → 재생성 → 마이그레이션
npm run dc -- <args>    # 임의의 docker compose 명령
```

> **WSL2는 살아 있는 WSL 세션이 하나도 없으면 유틸리티 VM을 내린다.** `docker compose up` 은 명령이 끝나면 세션도 닫히므로, 1~2분 뒤 VM이 내려가고 Postgres·Valkey가 같이 멈춘다. 앱은 `ECONNREFUSED 127.0.0.1:5432` 를 맞는다 — **이 오류는 `message` 가 비어 있고 `code` 에만 정보가 있다.**
>
> `npm run db:up` 이 **세션 유지 프로세스를 자동으로 띄운다**(`scripts/dc.mjs`). 그게 도는 동안 VM이 내려가지 않는다(6분 무활동 검증). `npm run db:down` 이 정리하고, 끄려면 `WSL_KEEPALIVE=0`.
>
> ⚠ **진단할 때 속기 쉬운 함정**: `docker compose ps` 로 상태를 물어보는 **그 명령이 VM을 되살린다.** 그래서 확인해 보면 늘 "방금 뜬"(`Up 1 second`) 컨테이너가 보이고, 정작 앱을 열 때는 죽어 있다. 컨테이너가 죽은 게 아니라 **VM이 통째로 내려가 있던 것**이다. 이 착시에 여러 번 걸렸다.
>
> `.wslconfig` 의 `vmIdleTimeout=-1` 은 **WSL 2.7.13 에서 동작하지 않는 것을 확인했다** (`[wsl2]`·`[experimental]` 양쪽 다 시도, 90초 유휴 후 여전히 내려감). 그건 타임아웃 **값**을 바꾸려는 접근이고, 위 방식은 타임아웃 **조건**("세션이 없다")을 성립하지 않게 한다. 안 되는 설정을 남겨두면 나중에 원인을 오해하게 되므로 넣지 않는다.
>
> DB가 필요한 테스트는 접속 실패 시 **건너뛴다.** CI의 `db` 잡은 `REQUIRE_DB=1` 로 돌려서 건너뛰지 못하게 한다 — 조용히 skip 되기만 하면 그 테스트는 썩는다.

`db:*` 스크립트는 [`scripts/dc.mjs`](scripts/dc.mjs)를 거친다. Windows에서는 `wsl -d Ubuntu` 안에서 실행하고, Linux·macOS에서는 `docker`를 그대로 호출한다. 컨테이너가 발행한 포트는 WSL2 localhost 포워딩으로 Windows의 `localhost:5432` · `localhost:6379`에 그대로 도달한다.

DB collation은 **한 번 정하면 못 바꾼다.** ICU + `ko-KR`로 초기화하므로, 이미 만든 볼륨이 있다면 `db:reset` 후에 적용된다.

### 왜 Rancher Desktop을 쓰지 않는가 (이 환경에서 겪은 것)

Rancher Desktop 1.24.0을 먼저 설치했으나 WSL 2.7.13과의 조합에서 **Win32 socket proxy가 크래시-재시작 루프**를 돌았다.

- `docker` 명령이 기동 후 **40~50초만 동작**하다 `failed to connect to the backend: timed out dialing Hyper-V socket`으로 죽는다
- `%LOCALAPPDATA%\rancher-desktop\logs\background.log`에 `Background process Win32 socket proxy (pid ...) exited with status 1`이 1초 간격으로 반복
- `docker.log`가 226MB까지 부풀었다
- 레지스트리 `HKLM\...\Virtualization\GuestCommunicationServices`에 **Rancher Desktop의 vsock 서비스 GUID가 등록되지 않았다** (WSL 기본 2개만 존재). 관리자 권한으로 재실행해도 등록되지 않았다.
- Kubernetes 끄기, 백엔드 재시작, 관리자 실행 모두 효과 없음

컨테이너와 포트 포워딩은 멀쩡했으므로 문제는 **Windows↔WSL 제어 브리지 하나**였다. Ubuntu 안에 Docker Engine을 직접 설치하면 그 브리지를 아예 안 거친다.

이 경험이 남긴 설계 원칙 하나: **`scripts/verify-db.mjs`는 `docker compose exec`가 아니라 앱과 같은 TCP 경로로 접속한다.** 검증은 실제 사용 경로를 재현해야 한다 — 그렇지 않으면 DB가 멀쩡한데 죽었다고 잘못 보고한다. 실제로 그랬다.

## 스키마 마이그레이션

`db/migrations/NNNN_snake_case.sql` — raw SQL. ORM이 스키마를 소유하지 않는다.

정본 스키마가 부분 인덱스 · GIN on uuid[] · 생성 컬럼 · 파티셔닝 · DEFERRABLE 순환 FK를 쓰기 때문이다. 스키마를 소유하려는 ORM은 이것들을 표현하지 못하거나 매번 싸운다. **스키마는 SQL로 쓰고, 애플리케이션은 그것을 읽기만 한다.**

- 번호는 단조 증가하며 재사용하지 않는다.
- **적용된 마이그레이션 파일은 수정하지 않는다.** 러너가 체크섬을 검사해 어긋나면 실행을 거부한다. 고칠 것이 있으면 새 마이그레이션을 추가한다.
- 각 마이그레이션은 하나의 트랜잭션에서 돈다. `CREATE INDEX CONCURRENTLY` 처럼 트랜잭션 안에서 못 도는 것이 있으면 파일 첫 줄에 `-- migrate:no-transaction`.
- 각 파일 머리에 **정본 문서의 어느 절을 옮긴 것인지** 적는다.
- 표현 가능한 불변식은 `CHECK` · 부분 UNIQUE 인덱스로 **승격**한다. 주석으로만 남기지 않는다. 승격했으면 `scripts/verify-schema/` 에 **거부되는지 확인하는 프로브**를 다음 번호의 파일로 추가한다(`npm run db:verify:schema -- <이름>` 이면 그것만 돈다 · 새 테이블은 `001-tables.mjs` 의 목록에도) — CHECK을 걸어놓고 동작을 확인하지 않으면 걸지 않은 것과 같다.

## 권한 코드 규칙

정본 §3.3 규칙 A2: **level 은 전순서가 아니다.** `create` 는 `view` 를 포함하지 않는다.

- 레벨을 정수로 매겨 비교하지 않는다. `src/lib/permissions/levels.ts` 는 레벨 비교 함수를 **의도적으로 제공하지 않는다.**
- 판정의 진실은 `CapSet`(capability 비트마스크)이다. 물어야 할 질문은 `can(caps, 'edit_content')` 뿐이다.
- `displayLevel()` 은 **화면 표시 전용**이다. 반환된 레벨을 판정에 다시 넣으면 안 된다. 올림하지 않고 부분집합 중 최대를 고르므로 과소 표시일 수 있다.
- 매트릭스는 DB(`level_capability`)와 TS 상수 두 곳에 있다. `levels.db.test.ts` 가 일치를 강제한다. 한쪽만 고치면 CI가 막는다.

정본 불변식 A9: **`effective()` 의 입력은 `user_id` 가 아니다.**

- 권한을 묻는 모든 함수는 `SessionContext` 를 받는다. `UserId` 만 받는 권한 함수를 만들지 않는다.
- `SessionContext` 는 브랜디드 타입이라 리터럴로 만들 수 없다. **발급자는 둘뿐이다** — `resolveSessionContext()`(로그인 세션 **또는 공개 API 의 개인 토큰** — 토큰은 2026-11-16 사용자와 정했다 · 정본 [보강 API-1] · 둘 다 발급 전에 0단계 게이트 `can_enter_workspace`)와 `resolveDelegatedContext()`(DB automation 을 **만든 사람**으로 실행하는 위임 · 발급 전에 그 사람의 멤버십을 지금 다시 본다 · 자동화 5b-1 — 2026-10-10 사용자와 정했다). 셋째 발급자를 만들지 않는다.
- 위임 컨텍스트(`ctx.delegation` 이 있다)는 세션이 없다 — 세션에 매인 명령(비밀번호 · 2단계 인증)에 넘기지 않는다. 개인 토큰에서 온 컨텍스트도 같다(계정 · 세션 · 토큰 · 멤버 · 요금제 관리는 토큰으로 못 한다).
- 따라서 **`SessionContext` 를 갖고 있다는 것 자체가 "이 사용자는 이 워크스페이스에 들어올 수 있다"는 증명**이다. 우회하려면 타입을 캐스팅해야 하고, 그건 리뷰에서 보인다.

## 커밋 규칙

- 한 커밋 = 한 가지 변경. 작게 자주.
- 커밋 메시지는 한국어로 쓰되 prefix는 영어를 쓴다: `feat:` `fix:` `chore:` `docs:` `refactor:` `test:` `ci:`
- 기능 커밋에는 해당 F-ID를 본문에 남긴다 (예: `F-14-01`).
- `main`에 직접 푸시하지 않는다. 작업 브랜치 → PR.
