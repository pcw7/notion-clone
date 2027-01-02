#!/usr/bin/env node
/**
 * 에디터 실제 브라우저 검증 — `npm run e2e`
 *
 * 헤드리스 테스트(`node --test`)는 ProseMirror 의 모델·커맨드·계획을 검증하지만
 * **브라우저가 하는 일은 못 본다** — DOM 이 없고 MutationObserver 도 없다.
 * 이 스크립트가 없던 동안 브라우저에서만 드러나는 버그 넷이 헤드리스 테스트를
 * 전부 통과한 채 들어가 있었다(#30, 이 스크립트의 첫 실행에서 잡았다):
 *
 *   - 토글을 접어도 자식이 숨겨지지 않았다(W4 부터)
 *   - 접힌 토글을 블록 선택하면 선택이 풀렸다(#27)
 *   - 블록을 다른 블록의 첫 자식으로 옮기면 저장이 UNIQUE 위반으로 실패했다
 *   - Tab 이 하위 페이지 참조 밑으로 들여써서 저장이 거부됐다
 *
 * ──────────────────────────────────────────────────────────────────────
 * 의존성이 없다
 * ──────────────────────────────────────────────────────────────────────
 *
 * Playwright 같은 도구를 넣지 않는다. 이미 깔려 있는 Chromium 계열 브라우저
 * (Edge·Chrome)를 헤드리스로 띄우고, Node 에 내장된 `WebSocket` 으로 Chrome
 * DevTools Protocol 을 직접 부른다. 포인터·키 이벤트는 `Input.dispatch*` 로 보내므로
 * 브라우저 입장에서는 **진짜 입력**이다 — `setPointerCapture` 도 동작한다.
 *
 * ──────────────────────────────────────────────────────────────────────
 * 쓰는 법
 * ──────────────────────────────────────────────────────────────────────
 *
 *   npm run db:up        # DB 가 떠 있어야 한다
 *   npm run build        # 프로덕션 빌드를 검증한다(HANDOFF §6 — next dev 는 믿지 않는다)
 *   npm run e2e
 *
 * 서버는 이 스크립트가 직접 띄운다 — 앱(기본 3100)과 **협업 서버**(기본 3101)를 함께. 본문 편집은 협업 서버를 거쳐
 * 로그에 쌓이므로(CRDT 6d), 협업 서버가 없으면 편집이 저장되지 않는다. 앱에는 `COLLAB_URL` 로 알려 준다 —
 * `NEXT_PUBLIC_*` 는 빌드할 때 값이 박혀 검사 전용 포트를 쓸 수 없다.
 * 로그인 코드는 콘솔 메일러(`MAIL_TRANSPORT=console`)가 찍은 것을 서버 출력에서
 * 읽는다. 매 실행마다 새 계정·워크스페이스를 만든다.
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * 절을 더하는 법
 * ─────────────────────────────────────────────────────────────────────────────
 *
 * 이 파일은 뼈대다 — 서버 · 브라우저 · 여러 절이 함께 쓰는 도우미만 있다. 절은 `e2e/sections/<조각 ID>.mjs` 하나씩이고,
 * `e2e/order.json` 의 차례로 돈다. 새 절은 가까운 절 파일의 모양을 따라 만들고 차례표에 이름을 넣는다(빠뜨리면
 * `e2e-report.test.ts` 가 떨어진다). 절은 넘겨받은 `e2e` 에 있는 것만 쓰고, 여러 절이 쓸 도우미는 여기에 한 벌만 둔다.
 *
 * 환경 변수: `E2E_BROWSER`(브라우저 실행 파일 경로), `E2E_PORT`(서버 포트),
 * `E2E_HEADFUL=1`(창을 띄워서 본다).
 *
 * CI 에서는 돌리지 않는다(아직). 러너에 브라우저가 있어도, 이 검증이 안정적으로
 * 초록인지 로컬에서 먼저 쌓아 본 뒤에 넣는다 — 깜빡이는 CI 는 없는 CI 보다 나쁘다.
 */

import { spawn } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { delimiter, join } from 'node:path'
import { randomUUID } from 'node:crypto'
import { setTimeout as sleep } from 'node:timers/promises'
import { fileURLToPath } from 'node:url'
import { sweepE2eTemp } from './sweep-e2e-temp.mjs'

const ROOT = fileURLToPath(new URL('..', import.meta.url))

/** `.env` 를 아주 단순하게 읽는다(`migrate.mjs` · `collab-server.mjs` 와 같다). 이미 있는 환경 변수가 이긴다. */
function loadEnv(file = join(ROOT, '.env')) {
  if (!existsSync(file)) return {}
  const out = {}
  for (const line of readFileSync(file, 'utf8').split('\n')) {
    const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)$/i)
    if (m) out[m[1]] = m[2].trim().replace(/^["']|["']$/g, '')
  }
  return out
}
for (const [key, value] of Object.entries(loadEnv())) process.env[key] ??= value

const { textRun, pageMentionRun, userMentionRun, mentionTarget, customEmojiMentionRun, dateMentionRun } = await import(new URL('../src/lib/contracts/rich-text.ts', import.meta.url).href)
// 본문 준비 · 확인은 **서버 명령 경로**로 한다(CRDT 6e). 본문 저장 API(PUT)는 걷어냈다 — 편집은 협업 서버로만 간다.
const { resolveSessionContext } = await import(new URL('../src/lib/auth/session-context.ts', import.meta.url).href)
const { savePageBody, loadPageBody } = await import(new URL('../src/lib/block/save-page-body.ts', import.meta.url).href)
const { closePool, query: dbQuery } = await import(new URL('../src/lib/db/pool.ts', import.meta.url).href)
const { reset: resetRate } = await import(new URL('../src/lib/rate-limit.ts', import.meta.url).href)
const { closeValkey } = await import(new URL('../src/lib/valkey.ts', import.meta.url).href)
// 알림은 자기 글에는 오지 않는다 — 인박스를 보려면 동료가 하나 필요하다(코멘트 4조각).
const { createBareWorkspace, createUser, joinAs, visitAsOutsider } = await import(new URL('../src/lib/testing/db-fixtures.ts', import.meta.url).href)
const { createDiscussion } = await import(new URL('../src/lib/comment/discussion.ts', import.meta.url).href)
// 판의 끝 줄 — 느린 절 · 알려진 실패(§7)를 가른 새 실패 · 다시 돌릴 게이트(e2e 도구 2조각)
const { countsLine, formatSeconds, gateParents, gatePick, rerunGates, rerunLine, SECTION_THREW, shardPick, slowest, splitFailures, thrownDetail } = await import(new URL('../src/lib/testing/e2e-report.ts', import.meta.url).href)
const { e2eOrder, readE2eSections } = await import(new URL('../src/lib/testing/e2e-sources.ts', import.meta.url).href)

const PORT = Number(process.env.E2E_PORT ?? 3100)
const COLLAB_PORT = Number(process.env.E2E_COLLAB_PORT ?? 3101)
// 페이지 웹훅의 받는 서버(4e-3) — 앱이 이 host:port 로만 바깥 요청의 검사를 비켜 간다(`OUTBOUND_ALLOW_HOSTS` · net/outbound.ts)
const HOOK_PORT = Number(process.env.E2E_HOOK_PORT ?? 3102)
// 가짜 AI 공급자(AI-1) — 판 내내 띄운다. **진짜 공급자를 부르지 않는다**: `.env` 에 진짜 키가 있어도 이 판의 앱 · 이 러너는 세 줄 모두
// 가짜를 가리킨다(앱은 받은 환경이 `.env` 를 이긴다). 전체 판의 복사본(e2e:full)은 PORT + 3 이라 겹치지 않는다.
const AI_PORT = Number(process.env.E2E_AI_PORT ?? PORT + 3)
const { startFakeAiProvider, FAKE_AI_KEY, FAKE_AI_MODEL, FAKE_AI_VISION_MODEL } = await import(new URL('../src/lib/testing/fake-ai-provider.ts', import.meta.url).href)
process.env.AI_BASE_URL = `http://127.0.0.1:${AI_PORT}/v1`
process.env.AI_API_KEY = FAKE_AI_KEY
process.env.AI_MODEL = FAKE_AI_MODEL
// 그림을 읽는 모델(FI-3) — 가짜 공급자는 그림을 이 모델에만 받는다(`.env` 의 것을 덮는다 — 진짜 비전 모델을 부르지 않는다)
process.env.AI_VISION_MODEL = FAKE_AI_VISION_MODEL
process.env.AI_DAILY_CAP = '10000000' // 앱 전체 하루 카운터는 개발 DB 의 다른 판 · 시험과 함께 쓴다 — 이 판에서 막히지 않게(⚠ 상한 10,000,000 — 넘으면 `intIn` 이 기본 900 으로 돌아가 이 줄이 헛돈다)
const BASE = `http://localhost:${PORT}`
const COLLAB_URL = `ws://localhost:${COLLAB_PORT}`
const HEADFUL = process.env.E2E_HEADFUL === '1'
/** `E2E_CPU_THROTTLE=4` — 렌더러를 4배 느리게. 전체 판의 부하에서만 떨어지는 절을 홀로 재현할 때 쓴다(HANDOFF §6). */
const E2E_CPU_THROTTLE = Number(process.env.E2E_CPU_THROTTLE ?? 1)
/** `E2E_NET_LATENCY=300` — 브라우저의 요청마다 300ms 지연. 서버의 답을 기다리는 동안 앞서 가는 검사를 드러낸다(HANDOFF §6). */
const E2E_NET_LATENCY = Number(process.env.E2E_NET_LATENCY ?? 0)

// 응답의 본문은 늘 끝까지 읽는다 — 상태만 보고 버린 화면 응답은 서버의 스트리밍 도중에 연결을 닫을 수 있다(§3.3-276 ⑤). 그런 검사가
// 옛 절에 수십 곳이라 하나씩 `.text()` 를 붙이지 않고 여기서 한 번 — 사본(clone)을 끝까지 읽으면 원래 응답의 본문은 그대로 읽을 수
// 있다. 스트리밍으로 읽는 검사는 이것을 거치면 막힌다 — `rawFetch` 를 쓴다(표 변경 알림 2k-1 의 SSE). 전체 판의 "서버에서 오류"는 이것이 아니라 브라우저가 refresh 도중에 떠난
// 것이었다 — 그것은 `connect` 의 inflight 가 막는다(§3.3-278 ⑥). 이것은 해가 없어 남긴다.
const rawFetch = globalThis.fetch
globalThis.fetch = async (...args) => {
  const res = await rawFetch(...args)
  if (res.body !== null) await res.clone().arrayBuffer().catch(() => null)
  return res
}

// ── 결과 ──────────────────────────────────────────────────────────────

const results = []
function check(name, ok, detail = '') {
  results.push({ name, ok, gate: currentGate })
  console.log(`${ok ? '  o' : '  X'} ${name}${!ok && detail ? `\n      ${detail}` : ''}`)
}
/**
 * 골라 돌리기(E2E_ONLY) — 쉼표로 나눈 조각을 **게이트 제목**에 부분 일치시킨다(대소문자 무시).
 *
 *   E2E_ONLY="7c-7" npm run e2e            # 그 절과 늘 도는 것(로그인 · 시드 · [전체])만
 *   E2E_ONLY="보관,개인 페이지" npm run e2e   # 여러 절
 *   E2E_PHOTOS=<폴더> E2E_ONLY="…" npm run e2e   # 그 절이 찍는 사진을 폴더에 남긴다(주지 않으면 찍지 않는다)
 *   E2E_ONLY="relation 5b-1" npm run e2e     # 안긴 절(데이터베이스 표 게이트 안의 아홉) — 바깥 게이트의 몸도 함께 돈다(도구-6 · 안긴 다른 절은 건너뛴다)
 *   npm run e2e:affected -- --run            # 바꾼 파일이 닿는 게이트를 골라 돈다(testid · 주소 · 이 파일의 바뀐 줄)
 *   E2E_PERF=1 npm run e2e                   # 측정 판(10k-2 · LP-1) — 큰 페이지의 열기 · 스크롤 · 입력 · 목차 클릭을 CDP 트레이스로 잰다. 검사는 돌지 않는다.
 *                                            #   E2E_PERF_BLOCKS="2000,10000" 으로 페이지의 크기를 고른다(기본 2000). 기본 모양은 섞인 것(LP-1 — 맨 위 목차 + N 블록 ·
 *                                            #   10개마다 헤딩 · 할 일 · 글머리 2 · 인용 · 문단 5). E2E_PERF_SHAPE=paragraph 면 예전의 문단 N · 코드 1만 줄
 *                                            #   입력 구간의 CPU 프로파일을 패키지별로 묶으려면 소스맵이 든 빌드로 — PERF_SOURCEMAPS=1 npm run build
 *   PERF_SQL=1 E2E_PERF=1 npm run e2e        # 열기 장면에 서버의 쿼리 워터폴(10l-1) — 쿼리 수 · 단계 · 머리별 횟수 · 합(pool.ts 의 [sql] 줄)
 *
 * 조각마다는 **바꾼 것이 닿는 게이트**만 돈다(`npm run e2e:affected` — 조각 이름으로 고르면 바꾼 부품을 함께 쓰는 다른 절을
 * 놓친다). **전체 판은 4조각마다 · 트랙 끝에** 돈다(2026-10-17 사용자와 정함 · HANDOFF §4 — 문서에 적는 숫자는 마지막
 * 전체 판의 것이다). 전체 판은 **머지된 main 을 복사본에서** 돌린다(`npm run e2e:full` — 따로 DB · 다른 포트 · 그동안 다음
 * 조각을 한다 · 2026-10-18 사용자와 정함).
 *
 * 판의 끝 줄(e2e 도구 2조각) — 느린 절 열둘 · HANDOFF §7 의 알려진 실패(`src/lib/testing/e2e-report.ts` 의 목록 · 종료 코드에 넣지
 * 않는다) · 새 실패와 그 게이트로 만든 `다시 돌리기: E2E_ONLY="…"` · `새 실패 N개 · 알려진 실패 K개` · 마지막에 `N / M 통과`.
 *
 * 데이터베이스 안쪽 절들은 우산 게이트('데이터베이스 표 …') 하나로 묶여 있어 그
 * 제목으로 켠다. 게이트 안의 section() 은 제목만 찍는다 — 필터는 sectionIf 가 달린 게이트에만 있다.
 *
 * 게이트의 몸은 늘 여는 줄 끝의 `{ try {` 로 열고 `} catch (thrown) { await sectionThrew(thrown) } }` 로 닫는다(도구-5) — 한 절의
 * 예외는 그 절의 실패 하나이고 판은 다음 절로 간다. `e2e-report.test.ts` 가 절 파일을 읽어 지킨다(주석에 게이트 함수를 따옴표 제목과
 * 함께 쓰지 않는다 — 그 검사와 영향 판이 게이트로 읽는다).
 *
 * ⚠ 골라 돌릴 절은 **자기 데이터를 스스로 만들어야** 한다(7a 이후 절들이 그렇다). 앞 절이 만든 것에 기대는 절을
 * 홀로 켜면 깨진다 — 그런 절은 기대는 절과 함께 켠다.
 */
const E2E_ONLY = (process.env.E2E_ONLY ?? '')
  .split(',')
  .map((s) => s.trim().toLowerCase())
  .filter((s) => s !== '')
let gatesRun = 0
let gatesSkipped = 0
// 측정 판(E2E_PERF)이 돌았다 — 검사 요약 대신 측정이 끝났다고 말한다.
let perfRan = false
// 지금 도는 절 — 서버가 오류(⨯)를 찍은 순간의 절을 함께 적는다(전체 판의 "서버에서 오류"가 어느 절에서 났는지 · §3.3-278 ⑥).
let currentSection = '(준비)'
// 지금 도는 게이트 — 떨어진 검사를 다시 돌릴 단위(E2E_ONLY 가 고르는 것). 앞의 늘 도는 절 · [전체]는 게이트 밖(null)이다.
let currentGate = null
// 절마다 걸린 시간 — 다음 절이 시작할 때 앞 절을 닫는다(판 끝에 느린 절 열둘).
const timings = []
let sectionStartedAt = performance.now()
function enterSection(title) {
  const now = performance.now()
  timings.push({ title: currentSection, ms: now - sectionStartedAt })
  sectionStartedAt = now
  currentSection = title
}
// 절마다 파일 하나(`e2e/sections/*.mjs`) · 차례는 `e2e/order.json`. 서버를 띄우기 전에 모두 읽는다 — 문법이 틀린 절이 판 가운데에서 드러나지 않게.
// `E2E_SHARD="2/3"` 이면 셋으로 나눈 둘째 조각만(전체 판이 나눠 돈다 · `e2e-full.mjs`).
const SECTIONS = await Promise.all(shardPick(e2eOrder(ROOT), process.env.E2E_SHARD).map(async (name) => (await import(`./e2e/sections/${name}.mjs`)).default))
// 게이트마다 그것을 품은 바깥 게이트들 — 안긴 절은 바깥의 몸 안에서 불리므로 안쪽을 고르면 바깥도 켠다(도구-6).
const GATE_PARENTS = gateParents(readE2eSections(ROOT).map((s) => s.source).join('\n'))
// 절을 여러 개 돌면 소유자의 내려받기 수가 10분 10번(`lib/export/rate.ts`)에 닿아 뒤의 익스포트 절이 429 를 받는다 — 게이트를 켤 때마다
// 그 사용자 · 워크스페이스의 수를 지운다(시험의 준비일 뿐 · 제품의 한도는 그대로 · 한도를 재는 e2e 절은 없다). 로그인한 뒤에 채운다.
let resetDownloadRate = () => undefined
function sectionIf(title) {
  const pick = gatePick(title, E2E_ONLY, GATE_PARENTS)
  const on = pick !== null
  if (on) {
    gatesRun += 1
    resetDownloadRate()
    enterSection(title)
    currentGate = title
    console.log(`\n[${title}]${pick === 'inner' ? ' — 안긴 절을 골라 바깥도 켠다' : ''}`)
  } else {
    // 꺼진 바깥 안의 절은 불리지 않는다 — 함께 건너뜀으로 센다(실행 + 건너뜀 = 게이트 수)
    gatesSkipped += 1 + [...GATE_PARENTS.values()].filter((outer) => outer.includes(title)).length
    console.log(`\n[${title}] — 건너뜀 (E2E_ONLY)`)
  }
  return on
}

function section(title) {
  enterSection(title)
  console.log(`\n[${title}]`)
}

// ── 브라우저 찾기 ─────────────────────────────────────────────────────

function findBrowser() {
  if (process.env.E2E_BROWSER) return process.env.E2E_BROWSER
  const env = process.env
  const candidates =
    process.platform === 'win32'
      ? [
          join(env['ProgramFiles(x86)'] ?? 'C:\\Program Files (x86)', 'Microsoft', 'Edge', 'Application', 'msedge.exe'),
          join(env.ProgramFiles ?? 'C:\\Program Files', 'Microsoft', 'Edge', 'Application', 'msedge.exe'),
          join(env.ProgramFiles ?? 'C:\\Program Files', 'Google', 'Chrome', 'Application', 'chrome.exe'),
          join(env.LOCALAPPDATA ?? '', 'Google', 'Chrome', 'Application', 'chrome.exe'),
        ]
      : process.platform === 'darwin'
        ? [
            '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
            '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge',
            '/Applications/Chromium.app/Contents/MacOS/Chromium',
          ]
        : ['google-chrome', 'google-chrome-stable', 'chromium', 'chromium-browser', 'microsoft-edge'].flatMap(
            (name) => (env.PATH ?? '').split(delimiter).map((dir) => join(dir, name)),
          )
  return candidates.find((path) => path && existsSync(path)) ?? null
}

// ── 서버 ──────────────────────────────────────────────────────────────

let serverOutput = ''
/** 서버가 찍은 오류(⨯)마다 그때 돌던 절. */
const serverErrorSections = []
/**
 * 브라우저가 최근에 취소한 요청(종류 · 경로 · 시각) — 서버 오류에 직전 5초의 것을 붙인다. "The destination stream closed early" 는
 * 화면 렌더가 끊긴 것인데 어느 요청인지 말하지 않는다(#376 의 갤러리 2f-1 — 떠나는 순간 진행 중인 요청이 없었는데도 났다).
 */
const recentAborts = []

function startServer() {
  if (!existsSync(join(ROOT, '.next', 'BUILD_ID'))) {
    throw new Error('프로덕션 빌드가 없다. `npm run build` 를 먼저 돌려라.')
  }
  const server = spawn(
    process.execPath,
    [join(ROOT, 'node_modules', 'next', 'dist', 'bin', 'next'), 'start', '-p', String(PORT)],
    {
      cwd: ROOT,
      // 성능 계측(10e-1b) — 표본 비율 1(페이지 읽기마다) · 수집기의 절이 표에서 본다
      // 장소 찾기(MP-1)는 이 판의 받는 서버(HOOK_PORT 의 /geo)에 묻는다 — 바깥 서비스에 닿지 않는다
      // 패스키(PK-2)의 RP 출처는 이 판의 주소다(`passkeyAppUrl` — `PASSKEY_RP_ORIGIN`) — 가상 인증기는 이 서버의 출처로 서명하므로 빌드에 박힌 :3000 이면 안 된다
      env: { ...process.env, PASSKEY_RP_ORIGIN: BASE, MAIL_TRANSPORT: 'console', COLLAB_URL, OUTBOUND_ALLOW_HOSTS: `127.0.0.1:${HOOK_PORT}`, PLACE_SEARCH_URL: `http://127.0.0.1:${HOOK_PORT}/geo`, MAP_TILE_URL: 'off', PERF_SAMPLE_RATE: '1' },
      stdio: ['ignore', 'pipe', 'pipe'],
    },
  )
  const collect = (chunk) => {
    const text = chunk.toString('utf8')
    serverOutput += text
    for (const line of text.split('\n')) {
      if (!line.includes('⨯')) continue
      const aborts = recentAborts.filter((a) => Date.now() - a.at < 5000).map((a) => `${a.type} ${a.path} (${Date.now() - a.at}ms 전)`)
      serverErrorSections.push(`[${currentSection} · 마지막 검사: ${results.at(-1)?.name ?? '-'}] ${line.trim()}${aborts.length > 0 ? ` — 직전에 취소된 요청: ${aborts.join(' · ')}` : ''}`)
    }
  }
  server.stdout.on('data', collect)
  server.stderr.on('data', collect)
  return server
}

/**
 * 협업 서버(F-05-02) — 본문 편집이 여기를 거쳐 로그에 쌓인다.
 *
 * 오프라인 절은 이 프로세스를 **내렸다 올려서** 끊김을 만든다. `Network.setBlockedURLs` 로는 이미 열린 웹소켓이 끊기지
 * 않고, 네트워크를 통째로 끊으면 페이지 자체가 로드되지 않아 새로고침 시나리오를 볼 수 없다.
 */
function startCollabServer() {
  const collab = spawn(process.execPath, ['--disable-warning=MODULE_TYPELESS_PACKAGE_JSON', join(ROOT, 'scripts', 'collab-server.mjs')], {
    cwd: ROOT,
    env: { ...process.env, COLLAB_PORT: String(COLLAB_PORT), NEXT_PUBLIC_APP_URL: BASE },
    stdio: ['ignore', 'pipe', 'pipe'],
  })
  const collect = (chunk) => {
    serverOutput += chunk.toString('utf8')
  }
  collab.stdout.on('data', collect)
  collab.stderr.on('data', collect)
  return collab
}

/** 협업 서버가 받을 준비가 됐는가 — 웹소켓이 열리는지로 본다. */
async function waitForCollab() {
  for (let i = 0; i < 150; i += 1) {
    const opened = await new Promise((resolve) => {
      const socket = new WebSocket(COLLAB_URL)
      socket.onopen = () => {
        socket.close()
        resolve(true)
      }
      socket.onerror = () => resolve(false)
    })
    if (opened) return
    await sleep(200)
  }
  throw new Error(`협업 서버가 ${COLLAB_URL} 에서 뜨지 않았다\n${serverOutput.slice(-2000)}`)
}

async function waitForServer() {
  for (let i = 0; i < 150; i += 1) {
    try {
      await fetch(BASE)
      return
    } catch {
      await sleep(200)
    }
  }
  throw new Error(`서버가 ${BASE} 에서 뜨지 않았다\n${serverOutput}`)
}

/** 콘솔 메일러가 찍은 로그인 코드. */
async function loginCodeFor(email) {
  for (let i = 0; i < 100; i += 1) {
    const at = serverOutput.lastIndexOf(email)
    const code = at >= 0 ? serverOutput.slice(at).match(/코드\s*:\s*(\d{6})/)?.[1] : undefined
    if (code) return code
    await sleep(100)
  }
  throw new Error('서버 출력에서 로그인 코드를 찾지 못했다')
}

/** 콘솔 메일러가 찍은 초대 메일의 수락 링크(7g-1) — 운영 모드의 응답에는 개발 링크가 없다. 없으면 null. */
async function inviteLinkFor(email) {
  for (let i = 0; i < 50; i += 1) {
    const at = serverOutput.lastIndexOf(`받는 사람 : ${email}`)
    const link = at >= 0 ? serverOutput.slice(at).match(/수락 링크\s*:\s*(\S+)/)?.[1] : undefined
    if (link) return link
    await sleep(100)
  }
  return null
}

// ── CDP ───────────────────────────────────────────────────────────────

function connect(url) {
  const ws = new WebSocket(url)
  let seq = 0
  const pending = new Map()
  const pageErrors = []
  // 끝의 "페이지에서 오류가 나지 않았다" 에 붙이는 진단 — 언제 났는가 · 서버가 막 찍은 줄(서버 렌더의 오류는 화면에 번호만 온다 — React #441).
  // 서버의 줄은 화면의 오류보다 늦게 올 수 있어 조금 뒤에 뜬다
  const pageErrorNotes = []
  const notePageError = (text, objectId) => {
    pageErrors.push(text)
    const note = { text, at: `${currentSection} · 마지막 검사: ${results.at(-1)?.name ?? '-'}`, server: '' }
    pageErrorNotes.push(note)
    // 서버 렌더의 오류는 `digest` 로만 갈린다 — notFound · redirect 도 같은 번호(#441)로 온다
    if (objectId !== undefined) {
      rawSend('Runtime.getProperties', { objectId, ownProperties: true })
        .then((r) => (note.digest = r.result?.find((x) => x.name === 'digest')?.value?.value ?? ''))
        .catch(() => undefined)
    }
    const from = Math.max(0, serverOutput.length - 1500)
    setTimeout(() => (note.server = serverOutput.slice(from).trim().slice(-1500).replace(/\s*\n\s*/g, ' ⏎ ')), 1000).unref()
  }
  // 진행 중인 fetch · XHR(Network 이벤트) — 화면을 옮기기 전(`Page.navigate`)에 끝나기를 기다린다. 저장 뒤의 `router.refresh()` 가 아직
  // 스트리밍 중인데 검사가 곧바로 다른 주소로 가면 서버는 그 렌더를 "The destination stream closed early" 로 끊고 ⨯ 를 찍는다 —
  // 페이지가 쌓여 레이아웃이 느린 전체 판에서만 났다(§3.3-278 ⑥). 사용자는 결과가 그려진 것을 보고 떠나므로 기다리는 쪽이 사용자에 가깝다.
  const inflight = new Set()
  // 열린 SSE(표 변경 알림 · 2k-2) — 이게 열려 있으면 다른 곳의 쓰기가 **조금 뒤에** 이 페이지의 다시 읽기(때로 `router.refresh()`)를
  // 시작한다. 진행 중인 요청만 기다리면 그 뒤에 시작될 것을 놓친다 — 떠나기 전에 요청이 잠시 조용할 때까지 기다린다(아래 `send`).
  const eventStreams = new Set()
  // 받았지만 아직 다시 읽기가 시작되지 않은 "바뀌었다"(SSE 의 `changed`) — 받은 시각. 화면은 그 신호에 다시 읽는데(보드 · 갤러리 ·
  // 캘린더는 `router.refresh()`) 바쁘면 미루고 느린 판에서는 늦게 시작한다. 600ms 조용함만 보면 그보다 늦게 시작한 다시 읽기를 떠나며
  // 끊는다("The destination stream closed early" — 갤러리 2f-1 의 새 카드 뒤 검색 이동 · CPU 6배에서 재현 · #376 판).
  let changedAt = null
  // 이 탭의 쓰기 요청에 실린 기원(`x-view-origin` — 문서마다 하나 · RT-3 의 `personal` 이 그 값을 `origin` 으로 돌려준다)
  const ownOrigins = new Set()
  // 요청마다 종류 · 경로 — 취소로 끝나면 `recentAborts` 에 남긴다(서버 오류의 단서)
  const requests = new Map()
  // Next 의 링크 미리받기 요청 수(`next-router-prefetch` 머리) — 보이는 링크마다 미리받지 않는지 본다(10n-7)
  let prefetches = 0
  // 화면의 다시 읽기(미리받기가 아닌 RSC 요청 — `_rsc=` · 바뀐 행만 묻는 델타 — `/changes/delta` · RT-5 부터 보드 · 갤러리도)가 시작된 수 —
  // 떠나기 전 대기를 본다(10n-9)
  let rscStarted = 0
  // 붙잡힌 요청(`Fetch.enable` 의 패턴에 걸린 것) — 검사가 놓아 줄 때까지 서버에 닿지 않는다(표 변경 알림의 구독 전 틈 · #250)
  const paused = []
  // 진단(RT-3) — 이 탭이 받은 SSE 이벤트(최근 40) · 보낸 다시 읽기 · "봤다" 요청(최근 60). 판정에는 쓰지 않고 실패 글에만 싣는다.
  const eventLog = []
  const requestLog = []
  const noStoreLog = []
  ws.onmessage = (event) => {
    const msg = JSON.parse(event.data)
    if (msg.id && pending.has(msg.id)) {
      pending.get(msg.id)(msg)
      pending.delete(msg.id)
    } else if (msg.method === 'Network.requestWillBeSent') {
      requests.set(msg.params.requestId, { type: msg.params.type, path: String(msg.params.request.url).replace(/^https?:\/\/[^/]+/, '').slice(0, 160) })
      for (const [k, v] of Object.entries(msg.params.request.headers ?? {})) if (k.toLowerCase() === 'x-view-origin') ownOrigins.add(String(v))
      const prefetch = Object.keys(msg.params.request.headers ?? {}).some((k) => k.toLowerCase() === 'next-router-prefetch')
      if (prefetch) prefetches += 1
      else if (/_rsc=|\/changes\/delta\?/.test(String(msg.params.request.url))) rscStarted += 1
      if (!prefetch && /_rsc=|\/changes\/delta\?|\/notices(\?|$)/.test(String(msg.params.request.url))) {
        requestLog.push({ at: Date.now(), method: msg.params.request.method, path: String(msg.params.request.url).replace(/^https?:\/\/[^/]+/, '').slice(0, 120) })
        if (requestLog.length > 60) requestLog.shift()
      }
      if (msg.params.type === 'Fetch' || msg.params.type === 'XHR') {
        inflight.add(msg.params.requestId)
        // 신호 뒤의 다시 읽기가 시작됐다 — 이제 진행 중인 요청으로 기다린다. 링크의 미리받기는 다시 읽기가 아니다(올려 둔 링크가 미리받으면
        // 그것을 다시 읽기로 착각해 진짜 다시 읽기를 기다리지 않았다 — 10n-7 의 CPU 6배 판에서 갤러리의 `router.refresh()` 가 끊겼다)
        if (!prefetch) changedAt = null
      }
      if (msg.params.type === 'EventSource') eventStreams.add(msg.params.requestId)
    } else if (msg.method === 'Network.eventSourceMessageReceived') {
      // 화면이 다시 읽는 신호는 `changed` 만이 아니다 — 내 개인 필터 · 정렬(RT-3 · `personal`)과 구독 전의 틈에 그것이 바뀐 `ready`
      // (`personal: true`)도 다시 읽는다(`use-table-changes.ts`). `changed` 만 보던 때 RT-3 절 끝의 `Page.reload` 가 띠의 "봤다" 뒤
      // `personal` 로 시작된 다시 읽기를 끊어 "The destination stream closed early" 를 찍었다(67 · 68 끝 전체 판 연속 — HANDOFF §7)
      // 이 탭이 바꾼 것(`origin` 이 이 탭의 쓰기 요청에 실린 `x-view-origin`)은 화면이 버린다 — 기다리지 않는다(기다리면 떠날 때마다 상한 8초)
      const name = msg.params.eventName
      const data = String(msg.params.data ?? '')
      eventLog.push({ name, at: Date.now(), data: data.slice(0, 160) })
      if (eventLog.length > 40) eventLog.shift()
      const fromThisTab = name === 'personal' && [...ownOrigins].some((o) => data.includes(`"origin":"${o}"`))
      if (name === 'changed' || (name === 'personal' && !fromThisTab) || (name === 'ready' && /"personal":true/.test(data))) changedAt = Date.now()
    } else if (msg.method === 'Network.loadingFinished' || msg.method === 'Network.loadingFailed') {
      const request = requests.get(msg.params.requestId)
      if (msg.method === 'Network.loadingFailed' && request?.type === 'EventSource' && (msg.params.blockedReason !== undefined || /BLOCKED_BY_CLIENT/.test(String(msg.params.errorText ?? '')))) streamBlockedHere = true
      requests.delete(msg.params.requestId)
      if (msg.method === 'Network.loadingFailed' && msg.params.canceled && request !== undefined) {
        recentAborts.push({ ...request, at: Date.now() })
        if (recentAborts.length > 12) recentAborts.shift()
      }
      inflight.delete(msg.params.requestId)
      eventStreams.delete(msg.params.requestId)
    } else if (msg.method === 'Network.responseReceived') {
      // 진단(FX-17) — JS 요청(fetch · XHR)으로 `no-store` 응답을 받으면 그 문서는 뒤로 가기 캐시에 들지 못한다. 실패 글에만 싣는다
      const type = msg.params.type
      const cc = Object.entries(msg.params.response?.headers ?? {}).find(([k]) => k.toLowerCase() === 'cache-control')?.[1] ?? ''
      if ((type === 'Fetch' || type === 'XHR') && /no-store/i.test(String(cc))) {
        noStoreLog.push({ at: Date.now(), path: String(msg.params.response.url).replace(/^https?:\/\/[^/]+/, '').slice(0, 120), cc: String(cc).slice(0, 80) })
        if (noStoreLog.length > 20) noStoreLog.shift()
      }
    } else if (msg.method === 'Fetch.requestPaused') {
      paused.push(msg.params.requestId)
    } else if (msg.method === 'Runtime.exceptionThrown') {
      const d = msg.params.exceptionDetails
      notePageError(d?.exception?.description ?? d?.text, d?.exception?.objectId)
    } else if (msg.method === 'Runtime.consoleAPICalled' && msg.params.type === 'error') {
      notePageError(msg.params.args.map((a) => a.value ?? a.description).join(' '), msg.params.args.find((a) => a.subtype === 'error')?.objectId)
    }
  }
  const rawSend = (method, params = {}) =>
    new Promise((resolve, reject) => {
      const id = ++seq
      pending.set(id, (msg) => (msg.error ? reject(new Error(`${method}: ${msg.error.message}`)) : resolve(msg.result)))
      ws.send(JSON.stringify({ id, method, params }))
    })
  // 이 화면의 구독이 검사에 막혔나(SB-1) — 검사가 `Network.setBlockedURLs` 로 `*/changes*` 를 막은 채 화면을 열면 구독은 열리려다 곧바로
  // `net::ERR_BLOCKED_BY_CLIENT` 로 실패하고 브라우저는 다시 붙지 않는다. 막기를 풀어도 그 화면은 구독이 없는 채다(풀고 곧바로 `Page.reload`) —
  // 결함이 아니라 검사가 만든 상태이니 열리기를 기다리지 않는다(FL-3 상한의 가장 큰 몫). 떠나면 지운다.
  let streamBlockedHere = false
  const send = async (method, params = {}) => {
    // 새로고침도 떠나는 것이다 — 보드의 "+ 카드" 뒤 곧바로 `Page.reload` 하던 검사가 알림이 시작한 `router.refresh()` 를 끊어 ⨯ 를 찍었다
    // (전체 판 #237 · 4c-1). 기다림을 `Page.navigate` 에만 걸어 두었었다.
    if (method === 'Page.navigate' || method === 'Page.reload') {
      const settle = async () => {
        // 받은 "바뀌었다"의 다시 읽기가 시작되기를(신호 뒤 8초까지 — 전체 판의 부하에서 3초는 모자랐다) — 시작되면 진행 중인 요청으로 끝나기를 기다린다
        while (changedAt !== null && Date.now() - changedAt < 8000) await sleep(50)
        changedAt = null
        for (let waited = 0; inflight.size > 0 && waited < 3000; waited += 50) await sleep(50)
      }
      await settle()
      // 떠나는 화면이 다 살아나기를 먼저 — 문서를 다 받고(load) 메인 스레드가 비면(requestIdleCallback) 하이드레이션과 효과가 끝났다. 서버가
      // 그린 내용만 보고 넘어온 검사가 살아나는 중인 화면을 떠나면, 그 화면은 아래의 대기가 본 뒤에야 구독을 열고 렌더 뒤의 변경(방금의
      // 쓰기)을 곧바로 받아 다시 읽기를 시작한다 — 떠나는 이동이 그것을 끊어 "The destination stream closed early" 를 찍었다(갤러리 2f-1 ·
      // #380 · #381 의 전체 판 · CPU 6배 홀로 열 판 남짓에 한 번 — 구독이 화면이 선 지 1.15초 뒤에 열렸다 · HANDOFF §3.3-477). 상한 8초(전체 판의 부하에서 3초 상한이 모자라 늦게 시작한 다시 읽기를 떠나며 끊었다).
      await rawSend('Runtime.evaluate', {
        expression: `new Promise((resolve) => {
          const done = setTimeout(() => resolve(false), 8000)
          const idle = () => requestIdleCallback(() => { clearTimeout(done); resolve(true) }, { timeout: 8000 })
          if (document.readyState === 'complete') idle()
          else addEventListener('load', idle, { once: true })
        })`,
        awaitPromise: true,
      }).catch(() => undefined)
      // (SB-1) 원래 구독하지 않는 화면은 기다리지 않는다 — 행 페이지의 표(`variant=record` · `use-table-changes.ts`)와 대시보드 위젯 · 본문 안의 꺼진
      // 표(`WithoutTableChanges` — 한 페이지에 켜진 표 하나만 구독한다 · `data-live` · IB-1c) · 검사가 `*/changes*` 를 막은 화면(`streamBlockedHere`). 판 끝 요약의 상한은 "열릴 구독이 안 열린" 것만 센다.
      // 살아 있는 표 화면(`data-sync-full` — 표 · 보드 · 갤러리)인데 구독이 아직 안 열렸으면 열리기를 먼저(상한 4초) — 아래의 "조용함" 은
      // 열린 구독이 있을 때만 기다린다. 부하에서 하이드레이션이 길면 구독은 유휴 뒤에 열려 렌더 뒤의 변경을 그때 받고 다시 읽기를 시작한다 —
      // 구독이 없다고 기다림을 건너뛰면 그 다시 읽기를 떠나며 만난다(FL-2 · 떠나기 전 대기 절의 전체 판 `whileLeaving` +1)
      if (eventStreams.size === 0 && !streamBlockedHere) {
        const kinds = await rawSend('Runtime.evaluate', { expression: `[...document.querySelectorAll('[data-sync-full]')].filter((e) => e.dataset.variant !== 'record' && !e.closest('[data-testid="db-dashboard"]') && (!e.closest('.blk-inline-db') || !!e.closest('[data-live]'))).map((e) => (e.dataset.testid ?? '') + '/' + (e.dataset.variant ?? '') + (e.closest('[data-testid="db-grouped"]') && e !== e.closest('[data-testid="db-grouped"]') ? '/그룹 안' : ''))`, returnByValue: true })
          .then((r) => r?.result?.value ?? []).catch(() => [])
        const live = kinds.length > 0
        if (live) {
          // 비용을 센다(FL-3) — 이 기다림이 몇 번 · 얼마나 · 상한까지 갔는지 판 끝 요약이 보인다(판정에는 쓰지 않는다)
          const startedAt = Date.now()
          for (let waited = 0; eventStreams.size === 0 && waited < 4000 && !streamBlockedHere; waited += 50) await sleep(50)
          const path = await rawSend('Runtime.evaluate', { expression: 'location.pathname', returnByValue: true })
            .then((r) => String(r?.result?.value ?? '')).catch(() => '')
          ;(globalThis.__subWaits ??= []).push({ ms: Date.now() - startedAt, capped: eventStreams.size === 0, path, section: currentSection, kinds })
        }
      }
      // 표 변경 알림이 열려 있으면 — 방금의 쓰기가 일으킬 다시 읽기가 시작될 틈(서버가 250ms 모은다)까지 조용하기를 기다린다. 그 사이에
      // 온 신호도 본다(조용함을 기다리는 도중에 온 "바뀌었다"의 다시 읽기는 그 뒤에 시작된다)
      if (eventStreams.size > 0) {
        for (let round = 0; round < 4; round += 1) {
          await sleep(600)
          if (inflight.size === 0 && changedAt === null) break
          await settle()
        }
      }
      inflight.clear()
      eventStreams.clear()
      streamBlockedHere = false
      changedAt = null
    }
    return rawSend(method, params)
  }
  const opened = new Promise((resolve, reject) => {
    ws.onopen = resolve
    ws.onerror = reject
  })
  // 브라우저가 죽으면 소켓이 닫히고 대기 중인 요청의 응답은 영영 오지 않는다.
  // 그대로 두면 스크립트가 **실패하지 않고 매달린다** — 실제로 10분 넘게 조용히
  // 멈춰 있었다. 닫히는 순간 대기 중인 요청을 전부 실패시켜 어디서 죽었는지 남긴다.
  ws.onclose = () => {
    for (const settle of pending.values()) settle({ error: { message: '브라우저와의 연결이 끊겼다(브라우저가 종료됐다)' } })
    pending.clear()
  }
  /** 붙잡힌 요청을 모두 놓아 준다 — 놓은 수. */
  const releasePaused = async () => {
    const ids = paused.splice(0)
    for (const requestId of ids) await rawSend('Fetch.continueRequest', { requestId }).catch(() => undefined)
    return ids.length
  }
  /** 붙잡힌 요청을 **나중 것부터** 놓아 준다 — 서버가 받는 차례가 보낸 차례와 거꾸로인 경우를 흉내 낸다(10n-75) · 놓은 수. */
  const releasePausedReversed = async () => {
    const ids = paused.splice(0).reverse()
    for (const requestId of ids) await rawSend('Fetch.continueRequest', { requestId }).catch(() => undefined)
    return ids.length
  }
  /** 붙잡힌 요청을 모두 이 JSON 응답으로 채운다 — 서버에 닿지 않는다 · 채운 수(새 버전 알림 10h-1 — 바뀐 서버를 흉내 낸다). */
  const fulfillPaused = async (status, json) => {
    const ids = paused.splice(0)
    const body = Buffer.from(JSON.stringify(json)).toString('base64')
    for (const requestId of ids) {
      await rawSend('Fetch.fulfillRequest', {
        requestId, responseCode: status, responseHeaders: [{ name: 'content-type', value: 'application/json' }], body,
      }).catch(() => undefined)
    }
    return ids.length
  }
  /** 붙잡힌 요청을 모두 네트워크 오류로 끝낸다 — 끝낸 수(BD-7 — 청크를 받지 못한 경우). */
  const failPaused = async () => {
    const ids = paused.splice(0)
    for (const requestId of ids) await rawSend('Fetch.failRequest', { requestId, errorReason: 'Failed' }).catch(() => undefined)
    return ids.length
  }
  return {
    ws,
    send,
    opened,
    pageErrors,
    pageErrorNotes,
    releasePaused,
    failPaused,
    releasePausedReversed,
    fulfillPaused,
    pausedCount: () => paused.length,
    prefetchCount: () => prefetches,
    rscCount: () => rscStarted,
    // 진단 — `sinceMs`(Date.now() 기준) 이후 받은 SSE 이벤트 · 보낸 다시 읽기/봤다 요청을 "이름 +Nms data" 꼴 글로(RT-3)
    recentEvents: (sinceMs = 0) => eventLog.filter((e) => e.at >= sinceMs).map((e) => `${e.name} +${e.at - sinceMs}ms ${e.data}`),
    recentRequests: (sinceMs = 0) => requestLog.filter((r) => r.at >= sinceMs).map((r) => `${r.method} +${r.at - sinceMs}ms ${r.path}`),
    // 진행 중인 fetch · XHR(EventSource 는 빼고) — `clickSelector` 가 누르기 전에 끝나기를 잠깐 기다린다(도구-7)
    inflightCount: () => inflight.size,
    // 열려 있는 EventSource(구독) 수 — FL-1 진단(`Network.enable` 한 탭에서만 센다)
    openStreams: () => eventStreams.size,
    // `sinceMs` 이후 `no-store` 로 답받은 JS 요청(FX-17 진단 — 뒤로 가기 캐시를 막는다)
    noStoreResponses: (sinceMs = 0) => noStoreLog.filter((r) => r.at >= sinceMs).map((r) => `${r.path} [${r.cc}]`),
  }
}

/**
 * 평가 · 기다림 한 벌 — 주 탭과 둘째 탭이 같이 쓴다(도구-5 · HANDOFF §3.3-483).
 *
 * 평가가 예외를 내면 **그때의 문서**(주소 · readyState · contentType · 루트 요소)를 붙인다 — #388 의 영향 판에서 설정의 접근성 절이
 * `document.documentElement` 가 null 이라는 예외로 두 번 멈췄는데, 문서 상태가 없어 읽을 수 없었다.
 *
 * 기다림은 평가의 예외를 "아직" 으로 읽고 다시 묻는다 — `Page.navigate` 가 돌아온 직후의 새 문서는 파서가 시작하기 전이라 루트 요소가
 * 없을 수 있고, 평가 도중 이동이 시작되면 컨텍스트가 사라진다. 전에는 그 한 번으로 판 전체가 멈췄다. **끝까지 예외면 마지막 예외를
 * 던진다** — 조건이 거짓인 것과 물을 수 없었던 것은 다르다(`!(await waitFor(…))` 꼴의 부정 검사가 예외를 통과로 읽지 않게). 브라우저와의
 * 연결이 끊긴 것은 기다리지 않는다.
 */
function evaluator(cdpSend, isOpen, label) {
  const documentState = async () => {
    const r = await cdpSend('Runtime.evaluate', {
      expression: `JSON.stringify({ url: location.href, readyState: document.readyState, contentType: document.contentType, root: document.documentElement?.tagName ?? null })`,
      returnByValue: true,
    }).catch((e) => ({ result: { value: `(읽지 못했다 — ${e.message})` } }))
    return r.result?.value ?? '(읽지 못했다)'
  }
  const evaluate = async (expression) => {
    const r = await cdpSend('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true })
    if (r.exceptionDetails) {
      throw new Error(`${label}: ${r.exceptionDetails.exception?.description ?? r.exceptionDetails.text} — 그때 문서 ${await documentState()}`)
    }
    return r.result.value
  }
  const waitFor = async (expression, ms) => {
    const end = Date.now() + ms
    let thrown = null
    while (Date.now() < end) {
      try {
        if (await evaluate(expression)) return true
        thrown = null
      } catch (e) {
        if (!isOpen()) throw e
        thrown = e
      }
      await sleep(40)
    }
    if (thrown !== null) throw thrown
    return false
  }
  return { evaluate, waitFor }
}

async function launchBrowser(executable) {
  // 끊긴 판이 남긴 하루 넘은 임시 폴더 — 뒤에서 지운다(판은 기다리지 않는다)
  void sweepE2eTemp()
  const profile = mkdtempSync(join(tmpdir(), 'nc-e2e-'))
  const browser = spawn(
    executable,
    [
      ...(HEADFUL ? [] : ['--headless=new']),
      // 포트 0: 브라우저가 빈 포트를 골라 프로필 폴더의 DevToolsActivePort 에 적는다.
      '--remote-debugging-port=0',
      `--user-data-dir=${profile}`,
      '--window-size=1280,900',
      '--no-first-run',
      '--no-default-browser-check',
      // 뒤에 열린 탭의 프로세스 우선순위를 낮추지 않는다(FX-20) — CPU 가 바쁘면 새 탭 · 다른 탭이 15초 안에 그려지지 않았다. 보이는
      // 상태(`visibilityState`)와 타이머는 그대로라 "뒤에 있는 탭" 을 보는 검사의 뜻은 바뀌지 않는다.
      '--disable-renderer-backgrounding',
      // 오디오 · 비디오 블록의 시험이 사람의 스피커로 소리를 내지 않게
      '--mute-audio',
      'about:blank',
    ],
    { stdio: 'ignore' },
  )

  let port = null
  for (let i = 0; i < 150 && port === null; i += 1) {
    const file = join(profile, 'DevToolsActivePort')
    // 브라우저가 쓰는 중이면 Windows 는 EBUSY 를 던지고, 막 만든 파일은 비어 있다 — 둘 다 아직 없는 것과 같다
    try {
      port = Number(readFileSync(file, 'utf8').split('\n')[0]) || null
    } catch {
      port = null
    }
    if (port === null) await sleep(100)
  }
  if (port === null) throw new Error('브라우저의 DevTools 포트를 알아내지 못했다')

  let target = null
  for (let i = 0; i < 100 && target === null; i += 1) {
    try {
      const list = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json()
      target = list.find((t) => t.type === 'page') ?? null
    } catch {
      /* 아직 안 떴다 */
    }
    if (target === null) await sleep(100)
  }
  if (target === null) throw new Error('브라우저 페이지에 붙지 못했다')

  return { browser, profile, port, url: target.webSocketDebuggerUrl }
}

// ── 본문 ──────────────────────────────────────────────────────────────

async function main() {
  const executable = findBrowser()
  if (!executable) {
    throw new Error('Chromium 계열 브라우저(Edge·Chrome)를 찾지 못했다. E2E_BROWSER 로 경로를 지정하라.')
  }
  console.log(`브라우저: ${executable}`)
  console.log(`서버: ${BASE}`)

  // 앱보다 먼저 — 앱은 AI_BASE_URL 로 이것만 부른다
  const fakeAi = await startFakeAiProvider({ port: AI_PORT })
  const server = startServer()
  let collab = startCollabServer()
  let browser = null
  let profile = null
  let cdp = null
  const tabs = []

  /** 협업 서버를 내린다 — 끊김을 만드는 유일한 길(위 `startCollabServer`). */
  const stopCollab = async () => {
    if (collab === null) return
    const exited = new Promise((resolve) => collab.on('exit', resolve))
    collab.kill()
    collab = null
    await exited
  }
  const restartCollab = async () => {
    if (collab !== null) return
    collab = startCollabServer()
    await waitForCollab()
  }

  try {
    await waitForServer()
    await waitForCollab()

    // ── API 로 준비: 로그인 → 워크스페이스 → 페이지 → 본문 ──
    const json = { 'content-type': 'application/json', origin: BASE }
    // 동시에 뜬 판이 같은 밀리초에 시작하면 메일이 겹쳐 로그인 코드가 어긋난다 — 프로세스 번호까지 싣는다
    const email = `e2e+${Date.now()}-${process.pid}@example.com`
    let res = await fetch(`${BASE}/api/auth/request-code`, { method: 'POST', headers: json, body: JSON.stringify({ email }) })
    if (!res.ok) throw new Error(`request-code ${res.status} — DB 가 떠 있나? (npm run db:up)\n${serverOutput.slice(-2000)}`)
    const code = await loginCodeFor(email)
    res = await fetch(`${BASE}/api/auth/verify-code`, { method: 'POST', headers: json, body: JSON.stringify({ email, code }) })
    if (!res.ok) throw new Error(`verify-code ${res.status}`)
    const session = res.headers
      .getSetCookie()
      .find((c) => c.startsWith('nc_session='))
      ?.split(';')[0]
      .slice('nc_session='.length)
    if (!session) throw new Error('세션 쿠키가 없다')
    const authed = { ...json, cookie: `nc_session=${session}` }

    res = await fetch(`${BASE}/api/workspaces`, { method: 'POST', headers: authed, body: JSON.stringify({ name: 'E2E' }) })
    const { workspaceId } = await res.json()
    // 주 워크스페이스는 Business 다(8k-2) — 여러 절이 private teamspace 를 만들고 게스트를 들인다(Free 의 게이트 밖에서 그 기능을 본다).
    // 게이트 자체는 "요금제 게이트" 절이 자기 Free 워크스페이스에서 본다. 요금제는 명령으로만 바꾼다(8k-1).
    const { setWorkspacePlan } = await import(new URL('../src/lib/billing/plan.ts', import.meta.url).href)
    await setWorkspacePlan(workspaceId, 'business')

    // 본문을 준비하고 확인하는 길 — 명령 경로를 그대로 부른다(앱과 같은 DB).
    const resolved = await resolveSessionContext(session, workspaceId)
    if (!resolved.ok) throw new Error(`세션을 해석하지 못했다: ${resolved.reason}`)
    const ctx = resolved.context
    resetDownloadRate = () => {
      // `reset` 은 던지지 않는다 · 같은 연결의 명령은 차례대로라 절의 첫 내려받기보다 먼저 닿는다
      void resetRate('export:download:user', ctx.userId)
      void resetRate('export:download:workspace', workspaceId)
    }
    const saveBody = async (page, doc, options = {}) => {
      const result = await savePageBody(ctx, page, doc, options)
      if (!result.ok) throw new Error(`본문 준비 실패(${result.reason}): ${JSON.stringify(result)}`)
      return result
    }
    const readBody = async (page) => {
      const body = await loadPageBody(ctx, page)
      if (!body) throw new Error(`본문을 읽지 못했다: ${page}`)
      return body
    }
    res = await fetch(`${BASE}/api/workspaces/${workspaceId}/pages`, { method: 'POST', headers: authed, body: '{}' })
    const pageId = (await res.json()).page.id

    const ids = { A: randomUUID(), B: randomUUID(), C: randomUUID(), T: randomUUID(), t1: randomUUID(), D: randomUUID() }
    const nameOf = Object.fromEntries(Object.entries(ids).map(([k, v]) => [v, k]))
    const block = (id, type, text, children = []) => ({ id, type, title: [textRun(text)], properties: {}, format: {}, children })
    const doc = {
      blocks: [
        block(ids.A, 'paragraph', 'A'),
        block(ids.B, 'paragraph', 'B'),
        block(ids.C, 'paragraph', 'C'),
        block(ids.T, 'toggle', 'T', [block(ids.t1, 'paragraph', 't1')]),
        block(ids.D, 'paragraph', 'D'),
      ],
    }
    await saveBody(pageId, doc)

    /** 서버에 저장된 구조를 `A | A > a1` 꼴로. */
    const savedShape = async () => {
      const body = await readBody(pageId)
      const out = []
      const walk = (blocks, prefix) => {
        for (const b of blocks) {
          const n = b.title?.[0]?.text?.content ?? '·'
          out.push(prefix + n)
          if (b.children?.length) walk(b.children, `${prefix}${n} > `)
        }
      }
      walk(body.doc.blocks, '')
      return out.join(' | ')
    }
    /** 자동 저장(디바운스 1초)이 끝나기를 기다린다. */
    const settledShape = async (expected) => {
      let shape = ''
      for (let i = 0; i < 40; i += 1) {
        shape = await savedShape()
        if (shape === expected) return shape
        await sleep(150)
      }
      return shape
    }

    // ── 브라우저 ──
    const launched = await launchBrowser(executable)
    browser = launched.browser
    profile = launched.profile
    const devtoolsPort = launched.port
    cdp = connect(launched.url)
    await cdp.opened
    const { send, pageErrors, pageErrorNotes, releasePaused, failPaused, releasePausedReversed, fulfillPaused, pausedCount, prefetchCount, rscCount, inflightCount } = cdp

    const mainTab = evaluator(send, () => cdp.ws.readyState === WebSocket.OPEN, 'evaluate')
    const evaluate = mainTab.evaluate
    const waitFor = (expression, ms = 5000) => mainTab.waitFor(expression, ms)
    const move = (x, y, pressed = false) =>
      send('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y, button: pressed ? 'left' : 'none', buttons: pressed ? 1 : 0 })
    const press = (x, y) => send('Input.dispatchMouseEvent', { type: 'mousePressed', x, y, button: 'left', buttons: 1, clickCount: 1 })
    const release = (x, y) => send('Input.dispatchMouseEvent', { type: 'mouseReleased', x, y, button: 'left', buttons: 0, clickCount: 1 })
    const click = async (x, y) => {
      await move(x, y)
      await press(x, y)
      await release(x, y)
    }
    const KEYS = {
      Escape: [27, 'Escape'],
      Enter: [13, 'Enter'],
      ArrowDown: [40, 'ArrowDown'],
      ArrowRight: [39, 'ArrowRight'],
      End: [35, 'End'],
      Home: [36, 'Home'],
      PageDown: [34, 'PageDown'],
      '/': [191, 'Slash'],
      c: [67, 'KeyC'],
      v: [86, 'KeyV'],
      // 되돌리기 — 협업 편집기에서는 내 편집만 되돌린다(F-05-15).
      z: [90, 'KeyZ'],
      // W7 검색 오버레이 — `Mod+K` · `Mod+P` 로 열고 ↑↓ 로 고른다.
      k: [75, 'KeyK'],
      p: [80, 'KeyP'],
      ArrowUp: [38, 'ArrowUp'],
      Backspace: [8, 'Backspace'],
      // W8-b 표 그리드 — 칸 이동 · 비우기.
      ArrowLeft: [37, 'ArrowLeft'],
      Tab: [9, 'Tab'],
      Delete: [46, 'Delete'],
      // 인라인 수식(Phase 2 1b) — `Mod+Shift+E`.
      e: [69, 'KeyE'],
      // 칸 채우기 · 행 복제(FH-1 · DR-1) — `Mod+D`.
      d: [68, 'KeyD'],
      // 마지막 색 다시 쓰기(Phase 2 1e-1) — `Mod+Shift+H`.
      h: [72, 'KeyH'],
      // 페이지 안 찾기(10b) — `Mod+F`.
      f: [70, 'KeyF'],
      // 제안 모드(SG-1) — `Mod+Shift+Alt+S`.
      s: [83, 'KeyS'],
      // 서식 제안(SG-5a) — `Mod+B` · `Mod+I`.
      b: [66, 'KeyB'],
      i: [73, 'KeyI'],
      // AI 로 고치기(AI-3) — 글을 고른 `Mod+J`.
      j: [74, 'KeyJ'],
    }
    const SHIFT = 8
    // `Mod` 는 Mac 에서 Cmd(4), 그 외 Ctrl(2). 헤드리스 브라우저의 플랫폼을 따른다.
    const MOD = process.platform === 'darwin' ? 4 : 2
    const key = async (name, modifiers = 0) => {
      const [vk, code] = KEYS[name]
      const base = { key: name, code, windowsVirtualKeyCode: vk, nativeVirtualKeyCode: vk, modifiers }
      await send('Input.dispatchKeyEvent', { type: 'rawKeyDown', ...base })
      await send('Input.dispatchKeyEvent', { type: 'keyUp', ...base })
    }

    const rect = (selector) =>
      evaluate(`(() => { const e = document.querySelector(${JSON.stringify(selector)})
        if (!e) return null; const r = e.getBoundingClientRect(); return { x: r.x, y: r.y, w: r.width, h: r.height } })()`)
    /** 블록 자신의 줄(자식 제외). */
    const line = (id) => rect(`[data-block-id="${id}"] > *:first-child`)
    const order = () =>
      evaluate(`[...document.querySelectorAll('.blk-editor [data-block-id]')]
        .map((c) => c.firstElementChild.textContent.replace(/[▾▸]/g, '').trim())`)
    const selected = async () =>
      (await evaluate(`[...document.querySelectorAll('.blk-selected')].map((e) => e.getAttribute('data-block-id'))`)).map(
        (id) => nameOf[id] ?? id,
      )
    const same = (a, b) => JSON.stringify(a) === JSON.stringify(b)

    /** 이 블록의 핸들을 잡아 (tx, ty) 로 끈다. 놓지 않으면 드래그 중 상태로 돌아온다. */
    const drag = async (id, tx, ty, { drop = true } = {}) => {
      const l = await line(id)
      await move(l.x + 30, l.y + l.h / 2)
      await waitFor(`!!document.querySelector('.blk-gutter-grip')`)
      const g = await rect('.blk-gutter-grip')
      const gx = g.x + g.w / 2
      const gy = g.y + g.h / 2
      await move(gx, gy)
      await press(gx, gy)
      for (let i = 1; i <= 10; i += 1) {
        await move(gx + ((tx - gx) * i) / 10, gy + ((ty - gy) * i) / 10, true)
        await sleep(16)
      }
      if (drop) {
        await release(tx, ty)
        await sleep(80)
      }
    }

    /**
     * 같은 브라우저에 탭을 하나 더 연다 — 두 사람이 같은 페이지를 보는 장면(F-05-01).
     *
     * 쿠키는 프로필 전체가 공유하므로 로그인은 그대로다. 돌려주는 것은 그 탭의 `evaluate` · `waitFor` · 입력 · 닫기다.
     *
     * ⚠ 장면이 끝나면 **반드시 닫는다**(`close`). 새 탭은 앞에 서고, 뒤로 밀린 주 탭은 **프레임을 받지 못한다** — rAF · ResizeObserver 가
     * 멈추고 마우스 사건이 들어올 때만 한 프레임씩 돈다(`visibilityState` 는 그래도 `visible` 이라 속는다). 열어 둔 채였던 동안 그 뒤의
     * 절이 모두 그렇게 돌았고, 층(`AnchoredLayer`)이 자기 폭 변화를 재지 못하다 클릭이 강제한 첫 프레임에 뛰어 수식 절의 클릭이 빗나갔다.
     */
    // `network: true` — 그 탭의 SSE 이벤트 · 요청을 기록한다(`recentEvents` · `recentRequests` — RT-3 진단). 구독이 열리기 **전에** 켜야
    // 받으므로 빈 페이지로 연 뒤 `Network.enable` 하고 이동한다. 켜지 않은 탭은 두 기록이 늘 비어 있다(기본 — 다른 절의 동작을 바꾸지 않는다)
    const openTab = async (url, { network = false } = {}) => {
      const { targetId } = await send('Target.createTarget', { url: network ? 'about:blank' : url })
      let info = null
      for (let i = 0; i < 100 && info === null; i += 1) {
        const list = await (await fetch(`http://127.0.0.1:${devtoolsPort}/json/list`)).json()
        info = list.find((t) => t.id === targetId && t.webSocketDebuggerUrl) ?? null
        if (info === null) await sleep(100)
      }
      if (info === null) throw new Error('두 번째 탭에 붙지 못했다')
      const tab = connect(info.webSocketDebuggerUrl)
      await tab.opened
      // 예외로 끝난 절이 닫지 못한 탭을 `backToBaseline` 이 닫는다
      tab.targetId = targetId
      tabs.push(tab)
      await tab.send('Runtime.enable')
      await tab.send('Page.enable')
      if (network) {
        await tab.send('Network.enable')
        await tab.send('Page.navigate', { url })
      }
      const inTab = evaluator(tab.send, () => tab.ws.readyState === WebSocket.OPEN, 'evaluate(tab)')
      const evaluateIn = inTab.evaluate
      const waitForIn = (expression, ms = 10000) => inTab.waitFor(expression, ms)
      return {
        send: tab.send,
        evaluate: evaluateIn,
        waitFor: waitForIn,
        recentEvents: tab.recentEvents,
        recentRequests: tab.recentRequests,
        openStreams: tab.openStreams,
        /**
         * 이 탭의 본문 첫 블록 **끝**에 캐럿을 두고 친다.
         *
         * 두 탭이 같은 자리에 치면 글자가 서로 사이에 끼어 든다(CRDT 로서는 맞는 결과다 — 둘 다 남는다). 검사가 보려는 것은
         * "서로 지우지 않는가"이므로 자리를 갈라 친다.
         */
        async typeInBody(text) {
          const box = await evaluateIn(`(() => { const e = document.querySelector('.blk-editor'); const r = e.getBoundingClientRect()
            return { x: r.x + 40, y: r.y + 10 } })()`)
          await tab.send('Input.dispatchMouseEvent', { type: 'mousePressed', x: box.x, y: box.y, button: 'left', buttons: 1, clickCount: 1 })
          await tab.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: box.x, y: box.y, button: 'left', buttons: 0, clickCount: 1 })
          const end = { key: 'End', code: 'End', windowsVirtualKeyCode: 35, nativeVirtualKeyCode: 35 }
          // ★ 캐럿이 블록 끝에 설 때까지 End 를 누른다. 부하가 있으면 클릭의 선택 동기화가 End 보다 늦게 와서 캐럿을 클릭 자리(글
          //   가운데)로 되돌린다 — 바로 치면 글 가운데에 들어간다("첫째 둘째 탭 탭" · HANDOFF §3.3-327 ④). 사람은 그 틈에 치지 못한다.
          const caretAtEnd = `(() => {
            const s = getSelection()
            if (!s || !s.isCollapsed || !s.focusNode) return false
            const block = (s.focusNode.nodeType === 3 ? s.focusNode.parentElement : s.focusNode)?.closest('.blk')
            if (!block) return false
            const rest = document.createRange()
            rest.setStart(s.focusNode, s.focusOffset)
            rest.setEnd(block, block.childNodes.length)
            return rest.toString().length === 0
          })()`
          for (let i = 0; i < 20; i += 1) {
            await tab.send('Input.dispatchKeyEvent', { type: 'rawKeyDown', ...end })
            await tab.send('Input.dispatchKeyEvent', { type: 'keyUp', ...end })
            await sleep(50)
            if (await evaluateIn(caretAtEnd)) break
          }
          await tab.send('Input.insertText', { text })
        },
        /** 이 탭을 닫고 주 탭을 앞에 세운다 — 주 탭이 다시 프레임을 받는다(머리말). */
        async close() {
          await send('Target.closeTarget', { targetId })
          tab.ws.close()
          tabs.splice(tabs.indexOf(tab), 1)
          await send('Page.bringToFront')
        },
      }
    }
    /** 주 탭이 프레임을 받고 있는가 — rAF 다섯 번이 0.5초 안에 돈다(뒤로 밀린 탭은 마우스 사건 없이는 돌지 않는다). */
    const framesRunning = () => evaluate(`new Promise((ok) => {
      let n = 0
      const tick = () => { n += 1; if (n === 5) ok(true); else requestAnimationFrame(tick) }
      requestAnimationFrame(tick)
      setTimeout(() => ok(false), 500)
    })`)

    /**
     * 보존본(IndexedDB) — 서버가 확인하지 않은 편집(`collab/pending-store.ts`).
     *
     * 값은 Yjs update 바이트다. 글자는 그 안에 UTF-8 로 들어 있어 디코딩해 찾는다 — 무엇이 남아 있는지 보려면 그걸로 충분하다.
     */
    const PENDING_ROWS = `(async () => {
      try {
        const db = await new Promise((ok, no) => { const r = indexedDB.open('notion-clone-collab', 1); r.onsuccess = () => ok(r.result); r.onerror = () => no(r.error) })
        if (!db.objectStoreNames.contains('pending-edits')) return []
        const rows = await new Promise((ok) => { const r = db.transaction('pending-edits').objectStore('pending-edits').getAll(); r.onsuccess = () => ok(r.result) })
        return rows.map((row) => new TextDecoder().decode(new Uint8Array(row.update)))
      } catch { return [] }
    })()`
    const PENDING_EMPTY = `(async () => (await ${PENDING_ROWS}).length === 0)()`

    await send('Page.enable')
    await send('Runtime.enable')
    // 진행 중인 요청을 세려면 처음부터 받는다(`connect` 의 inflight). 오프라인 절이 다시 켜도 아무 일이 없다.
    await send('Network.enable')
    // 헤드리스는 창에 포커스가 없어서 클립보드 API 가 거부된다. 포커스를 흉내내고 권한을 준다.
    await send('Emulation.setFocusEmulationEnabled', { enabled: true })
    // 부하 흉내(e2e 도구) — 전체 판에서만 떨어지는 절을 홀로 재현한다. 렌더러의 CPU 를 N 배 느리게(Chrome 의 CPU 감속).
    if (E2E_CPU_THROTTLE > 1) await send('Emulation.setCPUThrottlingRate', { rate: E2E_CPU_THROTTLE })
    // 네트워크 지연 흉내 — 요청마다 N ms(서버 · 협업 서버가 느린 판). 화면이 서버의 답을 기다리는 동안 앞서 가는 검사를 드러낸다.
    if (E2E_NET_LATENCY > 0) await send('Network.emulateNetworkConditions', { offline: false, latency: E2E_NET_LATENCY, downloadThroughput: -1, uploadThroughput: -1 })
    await send('Browser.grantPermissions', { origin: BASE, permissions: ['clipboardReadWrite', 'clipboardSanitizedWrite'] })
    await send('Network.setCookie', { name: 'nc_session', value: session, domain: 'localhost', path: '/', httpOnly: true })
    await send('Page.navigate', { url: `${BASE}/w/${workspaceId}/${pageId}` })

    /**
     * 측정 판(E2E_PERF · 10k-2 · F-01-22) — 큰 페이지의 열기 · 스크롤(휠 30번) · 끝에서 다섯 글자를 CDP 트레이스로 잰다. 검사는 돌지 않는다.
     *
     * 장면마다 찍는 것: 벽시계 · **가장 바쁜 렌더러 주 스레드**의 바쁨(맨 바깥 작업의 합) · 50ms 초과 작업 수 · 자기 시간을 묶은 것(접근성 ·
     * 스타일 · 레이아웃 · 그리기 · 스크립트) · 상위 사건 · **스레드마다의 바쁨**(주 스레드가 놀 때 어디서 기다리는가 — 컴포지터 · 래스터 · GPU ·
     * 브라우저) · **브라우저 프로세스 주 스레드의 상위 사건**(접근성 · 입력 상태 갱신이 여기서 돈다). 주 스레드만 보면 틀린다 — 문단 3,000 의
     * 입력은 벽시계 1초에 주 스레드 90ms 였고 나머지는 브라우저 프로세스의 접근성 처리였다(HANDOFF §3.3-458). 입력은 `insertText`(브라우저가
     * 입력을 처리할 때까지)와 `evaluate`(주 스레드 · 브라우저가 CDP 를 처리할 때까지)로 갈라 적는다.
     *
     * 변형을 견줄 때(예: CSS 주입)는 **변형이 걸렸는지를 함께 찍는다** — 걸리지 않은 변형은 같은 조건의 반복이다(10k-2 의 첫 판).
     * 페이지는 이 판이 만든다 — 문단 N(E2E_PERF_BLOCKS · 기본 2000) · 코드 1만 줄. 본문 한 번의 쓰기 상한은 1MiB 라 문단은 4,000 안에서.
     */
    if (process.env.E2E_PERF === '1') {
      const perfVer = await (await fetch(`http://127.0.0.1:${devtoolsPort}/json/version`)).json()
      const perfWs = new WebSocket(perfVer.webSocketDebuggerUrl)
      await new Promise((ok) => { perfWs.onopen = ok })
      let perfSeq = 0
      const perfPend = new Map()
      let perfEvents = []
      let perfDone = null
      perfWs.onmessage = (e) => {
        const m = JSON.parse(e.data)
        if (m.id && perfPend.has(m.id)) { perfPend.get(m.id)(m); perfPend.delete(m.id) }
        else if (m.method === 'Tracing.dataCollected') perfEvents.push(...m.params.value)
        else if (m.method === 'Tracing.tracingComplete') perfDone?.()
      }
      const perfSend = (method, params = {}) => new Promise((ok) => { const i = ++perfSeq; perfPend.set(i, ok); perfWs.send(JSON.stringify({ id: i, method, params })) })
      const CATS = ['devtools.timeline', 'disabled-by-default-devtools.timeline', 'blink', 'toplevel', 'accessibility', 'v8', 'cc', 'loading', 'renderer.scheduler', 'ime', 'input', 'browser', 'gpu', 'viz']
      const BUCKET = [
        ['접근성', /^(SerializeLifecycleStage|RunAccessibilitySteps|Blink\.Accessibility|RenderAccessibilityImpl|AXObjectCache|LocalFrameView::RunAccessibilitySteps)/],
        ['스타일', /^(UpdateLayoutTree|Blink\.Style|Document::UpdateStyle$|StyleEngine|RecalcStyle|Blink\.ForcedStyleAndLayout)/],
        ['레이아웃', /^(Layout$|LocalFrameView::performLayout|LocalFrameView::layout|Blink\.Layout|InlineNode|LayoutBlock|Document::UpdateStyleAndLayout|LocalFrameView::UpdateStyleAndLayout|LocalFrameView::RunStyleAndLayout)/],
        ['그리기', /^(Paint|PrePaint|Blink\.Paint|Blink\.PrePaint|PaintArtifactCompositor|Commit$|Blink\.CompositingInputs|Compositing|UpdateLayer|Layerize|ProxyMain::BeginMainFrame|WebFrameWidgetImpl::UpdateLifecycle|LocalFrameView::UpdateLifecyclePhases|Blink\.UpdateLifecycle)/],
        ['스크립트', /^(FunctionCall|EvaluateScript|v8\.|V8\.|RunMicrotasks|TimerFire|EventDispatch|XHR|ParseHTML|CompileScript|CompileCode|RunPendingMicrotask|AsyncTask|MinorGC|MajorGC|TypingCommand|Editor::|GetSelectionOffsets)/],
        ['HitTest', /^HitTest/],
      ]
      /** 한 스레드의 사건을 시각순으로 걸으며 자기 시간을 이름마다 모은다. 맨 바깥 작업의 수 · 긴 작업 · 바쁨도 센다. */
      const selfTimes = (evs) => {
        evs.sort((a, b) => a.ts - b.ts || b.dur - a.dur)
        const self = new Map()
        const count = new Map()
        const stack = []
        let tasks = 0, longTasks = 0, maxTask = 0, busy = 0
        for (const e of evs) {
          while (stack.length > 0 && stack[stack.length - 1].end <= e.ts) stack.pop()
          const node = { end: e.ts + e.dur, child: 0 }
          if (stack.length > 0) stack[stack.length - 1].child += e.dur
          else { busy += e.dur; tasks += 1; if (e.dur > 50_000) longTasks += 1; maxTask = Math.max(maxTask, e.dur) }
          stack.push(node)
          e.__node = node
        }
        for (const e of evs) { self.set(e.name, (self.get(e.name) ?? 0) + (e.dur - e.__node.child)); count.set(e.name, (count.get(e.name) ?? 0) + 1) }
        return { self, count, tasks, longTasks, maxTask, busy }
      }
      const ms = (us) => Math.round(us / 1000)
      const top = (self, count, n) => [...self.entries()].sort((a, b) => b[1] - a[1]).slice(0, n).map(([name, us]) => `${name} ${ms(us)}×${count.get(name)}`).join(' · ')
      const traced = async (label, fn) => {
        perfEvents = []
        const complete = new Promise((ok) => { perfDone = ok })
        await perfSend('Tracing.start', { traceConfig: { includedCategories: CATS }, transferMode: 'ReportEvents' })
        const t0 = Date.now()
        const extra = await fn()
        const wall = Date.now() - t0
        await perfSend('Tracing.end')
        await complete
        const names = new Map()
        for (const e of perfEvents) if (e.ph === 'M' && e.name === 'thread_name') names.set(`${e.pid}:${e.tid}`, e.args.name)
        const perThread = new Map()
        for (const e of perfEvents) {
          if (e.ph !== 'X' || typeof e.dur !== 'number') continue
          const k = `${e.pid}:${e.tid}`
          if (!perThread.has(k)) perThread.set(k, [])
          perThread.get(k).push(e)
        }
        const busiest = (threadName) => { let evs = []; for (const [k, l] of perThread) if (names.get(k) === threadName && l.length > evs.length) evs = l; return evs }
        const main = selfTimes(busiest('CrRendererMain'))
        const browserMain = selfTimes(busiest('CrBrowserMain'))
        const buckets = Object.fromEntries(BUCKET.map(([b]) => [b, 0]))
        buckets['기타'] = 0
        for (const [name, us] of main.self) { const b = BUCKET.find(([, re]) => re.test(name)); buckets[b ? b[0] : '기타'] += us }
        // 스레드마다의 바쁨 — 겹침을 합친 길이
        const threadBusy = new Map()
        for (const [k, evs] of perThread) {
          let end = -1
          let sum = 0
          for (const e of evs) { if (e.ts >= end) { sum += e.dur; end = e.ts + e.dur } else if (e.ts + e.dur > end) { sum += e.ts + e.dur - end; end = e.ts + e.dur } }
          const name = names.get(k) ?? k
          threadBusy.set(name, (threadBusy.get(name) ?? 0) + sum)
        }
        console.log(`      [측정] ${label} — 벽시계 ${wall}ms · 주 스레드 바쁨 ${ms(main.busy)}ms · 작업 ${main.tasks}(50ms 초과 ${main.longTasks} · 최대 ${ms(main.maxTask)}ms)${extra ? ' · ' + extra : ''}`)
        console.log(`        ${Object.entries(buckets).map(([b, us]) => `${b} ${ms(us)}`).join(' · ')}`)
        console.log(`        상위: ${top(main.self, main.count, 8)}`)
        console.log(`        스레드: ${[...threadBusy.entries()].sort((a, b) => b[1] - a[1]).slice(0, 7).map(([n, us]) => `${n} ${ms(us)}`).join(' · ')}`)
        console.log(`        브라우저 상위: ${top(browserMain.self, browserMain.count, 6)}`)
      }
      const newPage = async () => (await (await fetch(`${BASE}/api/workspaces/${workspaceId}/pages`, { method: 'POST', headers: authed, body: '{}' })).json()).page.id
      const runs = (text) => { const out = []; for (let i = 0; i < text.length; i += 2000) out.push(textRun(text.slice(i, i + 2000))); return out }
      const paragraphs = (n) => Array.from({ length: n }, (_, i) => block(randomUUID(), 'paragraph', `문단 ${i} — 여기에 글이 조금 있다. 긴 페이지의 그리기 비용을 잰다.`))
      const codeLines = Array.from({ length: 10_000 }, (_, i) => `const v${i} = ${i} // c${i}`).join('\n')
      // ── 섞인 페이지(LP-1) — 맨 위에 목차 · 이어서 N 블록(10개마다 헤딩 1 · 할 일 1 · 글머리 2 · 인용 1 · 문단 5 — 헤딩은 N/10 개 · 1~3 단계가 돈다) ──
      const mixedBlocks = (n) => {
        const out = [{ id: randomUUID(), type: 'table_of_contents', title: [], properties: {}, format: {}, children: [] }]
        let headings = 0
        for (let i = 0; i < n; i += 1) {
          const id = randomUUID()
          const slot = i % 10
          if (slot === 0) { headings += 1; out.push(block(id, `heading_${(headings % 3) + 1}`, `제목 ${headings} — 블록 ${i} 부터의 절`)) }
          else if (slot === 1) out.push({ ...block(id, 'to_do', `블록 ${i} — 할 일 하나`), properties: { checked: i % 20 === 1 } })
          else if (slot === 2 || slot === 3) out.push(block(id, 'bulleted_list_item', `블록 ${i} — 글머리 항목이다`))
          else if (slot === 4) out.push(block(id, 'quote', `블록 ${i} — 인용 한 줄이다`))
          else out.push(block(id, 'paragraph', `블록 ${i} — 여기에 글이 조금 있다. 긴 페이지의 그리기 비용을 잰다.`))
        }
        return out
      }
      /** 한 번의 쓰기 상한(1MiB)을 넘지 않게 앞에서부터 늘려 가며 쓴다 — 같은 앞부분은 건너뛰므로 늘어난 조각만 쓴다. */
      const saveGrowing = async (page, all) => {
        for (let cut = 1500; ; cut += 1500) {
          await saveBody(page, { blocks: all.slice(0, Math.min(cut, all.length)) })
          if (cut >= all.length) break
        }
      }
      // 판이 크기를 반영하는지(반사실 · LP-1) — 만든 뒤 화면의 블록 수 · 목차 줄 수를 요청한 크기에서 센 기대와 맞대 본다. 다르면 판이 멈춘다.
      const pages = [['작은 페이지(블록 5)', pageId, 'D', null]]
      const shape = process.env.E2E_PERF_SHAPE === 'paragraph' ? 'paragraph' : 'mixed'
      for (const raw of (process.env.E2E_PERF_BLOCKS ?? '2000').split(',')) {
        const n = Number(raw.trim())
        if (!Number.isInteger(n) || n <= 0) continue
        const page = await newPage()
        if (shape === 'paragraph') {
          await saveBody(page, { blocks: paragraphs(n) })
          pages.push([`문단 ${n}`, page, `문단 ${n - 1} `, null])
        } else {
          await saveGrowing(page, mixedBlocks(n))
          pages.push([`섞인 ${n}(+목차)`, page, `블록 ${n - 1} `, { blocks: n + 1, headings: Math.ceil(n / 10) }])
        }
      }
      if (shape === 'paragraph') {
        const codePage = await newPage()
        await saveBody(codePage, { blocks: [...paragraphs(3), { id: randomUUID(), type: 'code', title: runs(codeLines), properties: { language: 'javascript' }, format: {}, children: [] }] })
        pages.push(['코드 1만 줄(+문단 3)', codePage, '// c9999', null])
      }
      // 협업 소켓이 받은 프레임(시각 · 바이트)을 쪽 안에서 적는다 — 새 문서마다 다시 걸린다
      await send('Page.addScriptToEvaluateOnNewDocument', {
        source: `(() => { const W = window.WebSocket; window.__wsLog = []; window.WebSocket = new Proxy(W, { construct(t, a) { const s = new t(...a); s.addEventListener('message', (e) => { window.__wsLog.push([Math.round(performance.now()), typeof e.data === 'string' ? e.data.length : (e.data.byteLength ?? e.data.size ?? 0)]) }); return s } }) })()`,
      })
      const { query: perfQuery } = await import(new URL('../src/lib/db/pool.ts', import.meta.url).href)
      const Y = await import('yjs')
      let sourceMaps = null
      const sourceMapOf = async (url) => {
        if (sourceMaps === null) sourceMaps = new Map()
        if (sourceMaps.has(url)) return sourceMaps.get(url)
        let consumer = null
        try {
          const { SourceMapConsumer } = await import('source-map-js')
          // 터보팩의 소스맵 이름은 청크 이름과 다르다 — 청크 끝의 `//# sourceMappingURL=` 줄을 따른다
          const js = await (await fetch(url)).text()
          const ref = /sourceMappingURL=(\S+)\s*$/.exec(js.slice(-300))?.[1]
          if (ref) {
            const res = await fetch(new URL(ref, url))
            if (res.ok) consumer = new SourceMapConsumer(await res.json())
          }
        } catch { consumer = null }
        sourceMaps.set(url, consumer)
        return consumer
      }
      /** 소스 경로 → 묶음 이름(패키지 · 우리 src 의 파일). */
      const groupOf = (source) => {
        const s = source.replace(/\\/g, '/')
        const nm = s.lastIndexOf('node_modules/')
        if (nm !== -1) { const rest = s.slice(nm + 13).split('/'); return rest[0].startsWith('@') ? `${rest[0]}/${rest[1]}` : rest[0] }
        const src = s.indexOf('/src/')
        return src !== -1 ? `src${s.slice(src + 4)}` : s
      }
      /** CPU 프로파일의 자기 시간을 묶음 단위로 — 소스맵이 있으면 소스 경로로, 없으면 청크 URL · 압축된 함수 이름으로(짐작). */
      const profileGroups = async (profile) => {
        const byId = new Map(profile.nodes.map((nd) => [nd.id, nd]))
        const selfUs = new Map()
        profile.samples.forEach((id, i) => selfUs.set(id, (selfUs.get(id) ?? 0) + (profile.timeDeltas[i] ?? 0)))
        const groups = new Map()
        let mapped = 0
        let total = 0
        for (const [id, us] of selfUs) {
          const cf = byId.get(id).callFrame
          if (cf.functionName === '(idle)' || cf.functionName === '(program)') continue
          total += us
          let key
          if (cf.url.startsWith('http')) {
            const consumer = await sourceMapOf(cf.url)
            const pos = consumer?.originalPositionFor({ line: cf.lineNumber + 1, column: cf.columnNumber })
            if (pos?.source) { key = groupOf(pos.source); mapped += us }
            else key = `?${cf.url.split('/').pop()}`
          } else key = cf.functionName === '(garbage collector)' ? 'GC' : cf.functionName || '(네이티브)'
          groups.set(key, (groups.get(key) ?? 0) + us)
        }
        const top = [...groups.entries()].sort((a, b) => b[1] - a[1]).slice(0, 15).map(([k, us]) => `${k} ${Math.round(us / 1000)}`).join(' · ')
        return `합 ${Math.round(total / 1000)}ms(소스맵으로 되짚은 비율 ${total === 0 ? 0 : Math.round((mapped / total) * 100)}%) 상위 15: ${top}`
      }
      const profiled = async (label, fn) => {
        await send('Profiler.enable')
        await send('Profiler.setSamplingInterval', { interval: 200 })
        await send('Profiler.start')
        await fn()
        const { profile } = await send('Profiler.stop')
        console.log(`        [프로파일] ${label} — ${await profileGroups(profile)}`)
      }
      /** 캐럿을 둘 컨테이너를 고르는 식(`blocks` 는 컨테이너 배열)으로 캐럿을 끝에 두고 다섯 글자를 친다. */
      const typeAt = async (pick) => {
        await evaluate(`(() => {
          const blocks = [...document.querySelectorAll('.blk-editor .blk-container')]
          const el = (${pick})(blocks).firstElementChild
          el.scrollIntoView({ block: 'center' })
          const r = document.createRange(); r.selectNodeContents(el); r.collapse(false)
          const s = getSelection(); s.removeAllRanges(); s.addRange(r)
          document.querySelector('.blk-editor').focus()
        })()`)
        await sleep(600)
        const times = []
        for (let i = 0; i < 5; i += 1) {
          const t0 = Date.now()
          await send('Input.insertText', { text: 'x' })
          const t1 = Date.now()
          await evaluate('0')
          times.push(`${t1 - t0}+${Date.now() - t1}`)
        }
        return times
      }
      for (const [label, page, lastText, expected] of pages) {
        await traced(`${label} · 열기`, async () => {
          const sqlMark = serverOutput.length
          const navAt = Date.now()
          await send('Page.navigate', { url: `${BASE}/w/${workspaceId}/${page}` })
          const editableOk = await waitFor(`document.querySelector('.blk-editor')?.getAttribute('contenteditable') === 'true'`, 90000)
          const editableMs = Date.now() - navAt
          const ok = await waitFor(`!!document.querySelector('.blk-editor') && document.querySelector('.blk-editor').textContent.includes(${JSON.stringify(lastText)})`, 90000)
          const textMs = Date.now() - navAt
          await sleep(500)
          const wsStat = await evaluate(`(() => { const l = window.__wsLog ?? []; return l.length === 0 ? '협업 프레임 없음' : '협업 수신 ' + l.length + '프레임 · ' + Math.round(l.reduce((s, f) => s + f[1], 0) / 1024) + 'KB · 첫 ' + l[0][0] + 'ms · 마지막 ' + l[l.length - 1][0] + 'ms(쪽 시작 기준)' })()`)
          // 서버의 쿼리 워터폴(PERF_SQL=1 · pool.ts 의 [sql] 줄 · 10l-1) — 시작 시각순으로 걸으며 앞의 것들과 겹치지 않는 쿼리가 새 단계를 연다.
          // 창은 열기부터 본문이 설 때까지라 그 뒤 클라이언트의 요청(perf 비컨 · 협업 연결)과 협업 서버의 배경 작업(투영)도 섞인다 — 프로세스
          // 표지(app · collab)와 큰 틈(>40ms)으로 가른다.
          const sqls = serverOutput.slice(sqlMark).split('\n').filter((l) => l.startsWith('[sql] ')).map((l) => {
            const [, start, dur, rows, ...rest] = l.split(' ')
            return { start: Number(start), dur: Number(dur), rows: Number(rows), sql: rest.join(' ') }
          }).sort((a, b) => a.start - b.start)
          if (sqls.length > 0) {
            const stages = []
            let stageEnd = -Infinity
            for (const q of sqls) {
              if (q.start >= stageEnd - 0.5) stages.push([])
              stages[stages.length - 1].push(q)
              stageEnd = Math.max(stageEnd, q.start + q.dur)
            }
            const first = sqls[0].start
            const wall = Math.max(...sqls.map((q) => q.start + q.dur)) - first
            const sum = sqls.reduce((s, q) => s + q.dur, 0)
            const byProc = { app: 0, collab: 0 }
            for (const q of sqls) byProc[q.sql.startsWith('collab:') ? 'collab' : 'app'] += 1
            console.log(`      [sql] 쿼리 ${sqls.length}개(app ${byProc.app} · collab ${byProc.collab}) · 합 ${sum.toFixed(0)}ms · 벽시계 ${wall.toFixed(0)}ms · 단계 ${stages.length}`)
            let prevEnd = first
            for (const [i, s] of stages.slice(0, 15).entries()) {
              const at = s[0].start - first
              const gap = s[0].start - prevEnd
              prevEnd = Math.max(...s.map((q) => q.start + q.dur))
              const longest = s.reduce((a, b) => (b.dur > a.dur ? b : a))
              console.log(`        ${String(i + 1).padStart(2)}단계 +${at.toFixed(0).padStart(4)}ms${gap > 40 ? ` (틈 ${gap.toFixed(0)}ms)` : ''} · ${s.length}개 · 가장 긴 ${longest.dur.toFixed(1)}ms ${longest.sql.slice(0, 64)}`)
            }
            if (stages.length > 15) console.log(`        … ${stages.length - 15}단계 더(마지막 +${(stages[stages.length - 1][0].start - first).toFixed(0)}ms)`)
            const heads = new Map()
            for (const q of sqls) { const k = q.sql.slice(0, 70); const h = heads.get(k) ?? { n: 0, sum: 0 }; h.n += 1; h.sum += q.dur; heads.set(k, h) }
            console.log(`        횟수 상위: ${[...heads.entries()].sort((a, b) => b[1].n - a[1].n).slice(0, 8).map(([k, h]) => `${h.n}× ${k.slice(0, 48)}`).join(' | ')}`)
            console.log(`        합 상위: ${[...heads.entries()].sort((a, b) => b[1].sum - a[1].sum).slice(0, 6).map(([k, h]) => `${h.sum.toFixed(0)}ms/${h.n}× ${k.slice(0, 48)}`).join(' | ')}`)
          }
          const nodes = await evaluate(`document.querySelectorAll('.blk-editor .blk-container').length`)
          const tocItems = await evaluate(`document.querySelectorAll('.blk-editor nav.blk-table_of_contents .blk-toc-item').length`)
          if (expected && (nodes !== expected.blocks || tocItems !== expected.headings)) {
            throw new Error(`판이 요청한 크기를 못 만들었다 — 블록 ${nodes}(기대 ${expected.blocks}) · 목차 줄 ${tocItems}(기대 ${expected.headings})`)
          }
          const paint = await evaluate(`(() => { const n = performance.getEntriesByType('navigation')[0]; const p = performance.getEntriesByType('paint'); return 'FCP ' + Math.round(p.find((x) => x.name === 'first-contentful-paint')?.startTime ?? -1) + 'ms · DCL ' + Math.round(n?.domContentLoadedEventEnd ?? -1) + 'ms' })()`)
          return `${ok && editableOk ? '본문 끝까지' : '⚠ 90초 안에 못 봤다'} · 블록 ${nodes} · 목차 줄 ${tocItems} · 입력 가능(contenteditable) +${editableMs}ms · 끝 글자 보임 +${textMs}ms · ${paint} · ${wsStat}`
        })
        // 크기(LP-1) — 힙(GC 뒤) · DOM 요소 수 · 페이지 Y.Doc 의 상태 크기 · doc_update 의 행 수와 바이트
        {
          await send('HeapProfiler.collectGarbage')
          await send('Performance.enable')
          const metrics = Object.fromEntries((await send('Performance.getMetrics')).metrics.map((m) => [m.name, m.value]))
          const elements = await evaluate(`document.getElementsByTagName('*').length`)
          const rows = await perfQuery(`SELECT seq, payload FROM doc_update WHERE page_id = $1 ORDER BY seq`, [page])
          const ydoc = new Y.Doc()
          for (const r of rows) Y.applyUpdate(ydoc, new Uint8Array(r.payload))
          const state = Y.encodeStateAsUpdate(ydoc).byteLength
          const logBytes = rows.reduce((s, r) => s + r.payload.length, 0)
          console.log(`      [크기] ${label} — JS 힙 ${(metrics.JSHeapUsedSize / 1048576).toFixed(1)}MB · DOM 요소 ${elements} · Y.Doc 상태 ${(state / 1024).toFixed(0)}KB · doc_update ${rows.length}행 합 ${(logBytes / 1024).toFixed(0)}KB`)
        }
        await traced(`${label} · 스크롤(휠 30번)`, async () => {
          const box = await rect('.blk-editor')
          for (let i = 0; i < 30; i += 1) {
            await send('Input.dispatchMouseEvent', { type: 'mouseWheel', x: box.x + 100, y: 300, deltaX: 0, deltaY: 800 })
            await sleep(60)
          }
          await sleep(400)
          return `문서 ${await evaluate('Math.round(document.scrollingElement.scrollTop)')}px`
        })
        if (expected) {
          // 목차 스크롤 스파이의 비용 — 맨 위로 돌아가 같은 휠 30번을 CPU 프로파일로(자기 시간을 묶음으로)
          await evaluate('window.scrollTo(0, 0)')
          await sleep(500)
          await profiled(`${label} · 스크롤(휠 30번)`, async () => {
            const box = await rect('.blk-editor')
            for (let i = 0; i < 30; i += 1) {
              await send('Input.dispatchMouseEvent', { type: 'mouseWheel', x: box.x + 100, y: 300, deltaX: 0, deltaY: 800 })
              await sleep(60)
            }
            await sleep(400)
          })
          await traced(`${label} · 가운데 블록에서 다섯 글자`, async () => {
            const times = await typeAt(`(b) => b[Math.floor(b.length / 2) + 6]`)
            return `한 글자(insertText+evaluate) ${times.join(', ')}ms`
          })
          await profiled(`${label} · 가운데 다섯 글자`, async () => { await typeAt(`(b) => b[Math.floor(b.length / 2) + 6]`) })
          await profiled(`${label} · 끝 다섯 글자`, async () => { await typeAt(`(b) => b[b.length - 1]`) })
        }
        await traced(`${label} · 끝에서 다섯 글자`, async () => {
          await evaluate(`(() => {
            const blocks = document.querySelectorAll('.blk-editor .blk-container')
            const el = blocks[blocks.length - 1].firstElementChild
            el.scrollIntoView({ block: 'center' })
            const r = document.createRange(); r.selectNodeContents(el); r.collapse(false)
            const s = getSelection(); s.removeAllRanges(); s.addRange(r)
            document.querySelector('.blk-editor').focus()
          })()`)
          await sleep(400)
          const times = []
          for (let i = 0; i < 5; i += 1) {
            const t0 = Date.now()
            await send('Input.insertText', { text: 'x' })
            const t1 = Date.now()
            await evaluate('0')
            times.push(`${t1 - t0}+${Date.now() - t1}`)
          }
          const tail = await evaluate(`(() => { const blocks = document.querySelectorAll('.blk-editor .blk-container'); return blocks[blocks.length - 1].textContent.slice(-12) })()`)
          return `한 글자(insertText+evaluate) ${times.join(', ')}ms · 끝 ${JSON.stringify(tail)}`
        })
        // 줄을 더하면(Enter) 뒤의 줄 머리가 모두 밀린다 — 글자 조각(50줄 · 줄 머리에서 가름)이 뒤의 조각을 전부 다시 쓰는지 본다(10k-3).
        if (expected) {
          // 목차 클릭 — 마지막(N/10 번째) 헤딩의 항목으로. 항목이 화면에 오게 굴려 둔 뒤(굴리기는 재지 않는다) 실제 클릭 → 그 헤딩이 화면 안에 서고 주소의 해시가 바뀔 때까지
          // (마지막 헤딩은 문서 끝 가까이라 화면 위쪽까지는 못 올라온다 — "화면 안"이 도착이다)
          await evaluate('window.scrollTo(0, 0)')
          await sleep(500)
          await evaluate(`(() => { const links = [...document.querySelectorAll('.blk-editor nav.blk-table_of_contents a.blk-toc-link')]; links[links.length - 1].scrollIntoView({ block: 'center' }) })()`)
          await sleep(1000)
          const target = await evaluate(`(() => {
            const links = [...document.querySelectorAll('.blk-editor nav.blk-table_of_contents a.blk-toc-link')]
            const a = links[links.length - 1]
            const r = a.getBoundingClientRect()
            return { x: r.x + 10, y: r.y + r.height / 2, id: a.getAttribute('href').slice(1), count: links.length, h: window.innerHeight }
          })()`)
          await traced(`${label} · 목차 클릭(마지막 헤딩 — ${target.count}번째)`, async () => {
            const t0 = Date.now()
            await click(target.x, target.y)
            const landedOk = await waitFor(`(() => { const c = document.querySelector('[data-block-id="${target.id}"]'); if (!c) return false; const t = c.getBoundingClientRect().top; return t >= 0 && t < window.innerHeight - 40 && window.location.hash === '#${target.id}' })()`, 20000)
            const info = landedOk ? '' : ` · 클릭 자리 (${Math.round(target.x)}, ${Math.round(target.y)}) 창 높이 ${target.h} · 지금 ${await evaluate(`(() => { const c = document.querySelector('[data-block-id="${target.id}"]'); return JSON.stringify({ top: c ? Math.round(c.getBoundingClientRect().top) : null, hash: location.hash.slice(0, 12), y: Math.round(scrollY) }) })()`)}`
            return `${landedOk ? '도착' : '⚠ 20초 안에 못 도착'} +${Date.now() - t0}ms${info}`
          })
          continue
        }
        const anchor = label.startsWith('코드') ? '// c99' : label.startsWith('문단') ? '문단 99 —' : 'C'
        await traced(`${label} · 100째 줄 끝에서 Enter 다섯 번`, async () => {
          const found = await evaluate(`(() => {
            const walker = document.createTreeWalker(document.querySelector('.blk-editor'), NodeFilter.SHOW_TEXT)
            for (let n = walker.nextNode(); n; n = walker.nextNode()) {
              const at = n.data.indexOf(${JSON.stringify(anchor)})
              if (at === -1) continue
              const nl = n.data.indexOf('\\n', at)
              const end = nl === -1 ? n.data.length : nl
              // 캐럿이 든 요소(코드면 조각)를 가운데로 — 캐럿 줄이 보여야 강조의 창이 거기로 온다. 블록 컨테이너를 굴리면 캐럿 줄이 안 보여
              // 첫 Enter 가 창을 옮기고 그 비용(창 뒤 조각 전부 다시 쓰기)이 Enter 의 것으로 섞인다(10k-3 의 첫 측정이 그랬다).
              n.parentElement.scrollIntoView({ block: 'center' })
              const r = document.createRange(); r.setStart(n, end); r.collapse(true)
              const s = getSelection(); s.removeAllRanges(); s.addRange(r)
              document.querySelector('.blk-editor').focus()
              return true
            }
            return false
          })()`)
          if (!found) return '⚠ 기준 글자를 못 찾았다'
          // 창이 캐럿 자리로 옮겨 자리 잡기를 기다린다(미룬 다시 읽기 150ms 포함)
          await sleep(900)
          const times = []
          for (let i = 0; i < 5; i += 1) { const t0 = Date.now(); await key('Enter'); await evaluate('0'); times.push(Date.now() - t0) }
          return `Enter 한 번 ${times.join(', ')}ms`
        })
      }
      perfWs.close()
      perfRan = true
      return
    }

    // ── 여러 절이 함께 쓰는 도우미 — 게이트(절) 안에 두면 블록 스코프에 갇혀 뒤 절이 못 본다(E2E_ONLY · #127) ──
    /**
     * 볼 수 없는 페이지를 연 답 — 7e-1 부터 404 가 아니라 **접근 요청 화면**이다(이 워크스페이스의 사람이 연 살아 있는 페이지 ·
     * F-06-15). 그 화면에 제목이 없는지도 본다 — 존재만 알린다(정본 §3.3 [보강] 접근 요청 ②).
     */
    const shownNoAccess = async (res, title = null) => {
      if (res.status !== 200) return false
      const html = await res.text()
      return html.includes('data-testid="no-access"') && (title === null || !html.includes(title))
    }
    const typeText = async (text) => {
      await send('Input.insertText', { text })
      await sleep(60)
    }
    /**
     * 그 요소에 지금 사건을 보내면 React 가 받는가(FX-20). DOM 노드의 `__reactProps$…` 키만 보면 이르다 — React 는 그것을 **그리는 중**에 붙이고,
     * 화면이 확정(commit)되기 전의 사건은 대상 없이 버린다(`getNearestMountedFiber` — Placement · Hydrating 이 남은 조상이 있으면 아직이다).
     * 큰 화면을 느린 CPU 가 그리면 그 사이가 수백 ms 라, 키가 붙자마자 누른 "공유" 가 버려져 패널이 열리지 않았다(전체 판 b175f64). 그래서
     * React 와 똑같이 센다: 4098 = Placement(2) | Hydrating(4096) · tag 3 = HostRoot.
     */
    const REACT_LIVE = `((el) => {
      const key = Object.keys(el).find((k) => k.startsWith('__reactFiber'))
      if (!key) return false
      const own = el[key]
      let mounted = own, node = own
      for (let next = own; next && !next.alternate; next = node.return) { node = next; if (node.flags & 4098) mounted = node.return }
      while (node.return) node = node.return
      return node.tag === 3 && mounted === own
    })`
    /**
     * 누르기 전에 React 가 그 요소에 붙기를 기다린다(FX-7) — 서버가 그린 단추는 하이드레이션 전에도 보이고, 그때 누르면 버려진다. BD-3(#807)이
     * 패널을 지연 로드로 바꾼 뒤 하이드레이션이 늦어져 "주소 열기 → 글자가 보이면 한 번 누르기" 절이 패널 없이 떨어졌다(FX-5 · FX-6 은 절마다
     * 다시 누르기로 고쳤다). 편집기(ProseMirror) 안은 React 가 그리지 않으므로 기다리지 않는다. 3초가 지나면 예전처럼 그대로 누른다.
     */
    const hydratedCheck = (find) => `(() => { const el = ${find}; return !el || !!el.closest('.ProseMirror') || ${REACT_LIVE}(el) })()`
    const clickText = async (text, selector = 'button') => {
      // 사이드바 구역의 머리(SS-1)는 뺀다 — "공유됨" 이 "공유" 를 품어 상단 바의 단추 대신 눌렸다(게스트 추가 요청 절)
      const find = `[...document.querySelectorAll(${JSON.stringify(selector)})].find((e) => !e.hasAttribute('data-section-toggle') && e.textContent.trim().includes(${JSON.stringify(text)}))`
      await waitFor(hydratedCheck(find), 3000)
      const box = await evaluate(`(() => {
        const el = ${find}
        if (!el) return null
        el.scrollIntoView({ block: 'center' })
        const r = el.getBoundingClientRect()
        return { x: r.x + r.width / 2, y: r.y + r.height / 2 }
      })()`)
      if (!box) return false
      await click(box.x, box.y)
      await sleep(150)
      return true
    }
    const panelText = () => evaluate(`document.querySelector('[role="dialog"][aria-label="공유 설정"]')?.textContent ?? '(패널 없음)'`)
    /** 화면에 있는 요소를 셀렉터로 누른다 — aria-label 로 고른다. */
    /**
     * 누른다 — **누를 자리에 그 요소가 있고 자리가 멈췄을 때**(도구-7). 잰 자리를 바로 누르면 앞 동작의 늦은 다시 그리기(진행 중이던 RSC ·
     * fetch 의 답)가 그 사이에 레이아웃을 밀어 다른 링크 · 단추에 떨어졌다 — 사이드바 맨 아래의 휴지통 열기가 "최근" 링크로(8e-3a · #443 ·
     * #444 의 영향 판에서 늘) · 공유 창의 초대 제출이 빗나가 초대가 가지 않았다(7d-1 · #441 · #445 의 전체 판). 그래서 ① 진행 중인 fetch ·
     * XHR 이 끝나기를 잠깐(1.5초까지) 기다리고 ② 화면 가운데로 굴린 뒤 그 점의 맨 위 요소가 그것(또는 그 안)인지 ③ 한 프레임 뒤에도 같은
     * 자리인지 본다. 끝내 맞지 않으면(일부러 덮인 요소를 누르는 검사) 마지막에 잰 자리를 그대로 누른다 — 예전 동작이다.
     */
    /**
     * 페이지 메뉴("···" · 디자인-2b) 안의 단추는 메뉴를 열고 누른다 — 메뉴 카드는 늘 DOM 에 있고 닫히면 숨는다(`hidden`). 누르려는 것이
     * 닫힌 카드 안이면 "···" 을 먼저 누른다. 아니면 아무것도 하지 않는다.
     */
    const revealInPageMenu = async (sel) => {
      const inClosed = await evaluate(`(() => { const el = document.querySelector(${JSON.stringify(sel)}); return !!el && !!el.closest('[data-testid="page-menu-list"][hidden]') })()`).catch(() => false)
      if (!inClosed) return
      for (let i = 0; i < 3; i += 1) {
        const box = await evaluate(`(() => {
          const el = document.querySelector(${JSON.stringify(sel)})
          const b = el?.closest('[data-testid="page-menu-list"]')?.parentElement?.querySelector('[data-testid="page-menu"]')
          if (!b) return null
          b.scrollIntoView({ block: 'center' })
          const r = b.getBoundingClientRect()
          return { x: r.x + r.width / 2, y: r.y + r.height / 2 }
        })()`)
        if (!box) return
        await click(box.x, box.y)
        if (await waitFor(`!document.querySelector(${JSON.stringify(sel)})?.closest('[data-testid="page-menu-list"][hidden]')`, 2000)) return
      }
    }
    // `settle: false` — 진행 중 요청을 기다리지 않는다(맨 위 요소 · 자리만 본다 · `clickReady` — 끝나지 않는 요청이 있는 화면에서 클릭마다 1.5초를 다 썼다)
    const clickSelector = async (sel, { settle = true } = {}) => {
      await revealInPageMenu(sel)
      await waitFor(hydratedCheck(`document.querySelector(${JSON.stringify(sel)})`), 3000)
      if (settle) for (let waited = 0; inflightCount() > 0 && waited < 1500; waited += 50) await sleep(50)
      const measure = `new Promise((resolve) => {
        const el = document.querySelector(${JSON.stringify(sel)})
        if (!el) return resolve(null)
        el.scrollIntoView({ block: 'center' })
        const at = () => {
          const r = el.getBoundingClientRect()
          const x = r.x + r.width / 2
          const y = r.y + r.height / 2
          const hit = document.elementFromPoint(x, y)
          return { x, y, on: hit !== null && (hit === el || el.contains(hit)) }
        }
        const first = at()
        let done = false
        const next = () => {
          if (done) return
          done = true
          const second = at()
          resolve({ x: second.x, y: second.y, steady: first.on && second.on && first.x === second.x && first.y === second.y })
        }
        // 프레임이 오지 않는 탭에서도 멈추지 않게 — 50ms 뒤에는 그대로 잰다
        requestAnimationFrame(next)
        setTimeout(next, 50)
      })`
      let box = null
      for (let i = 0; i < 8; i += 1) {
        box = await evaluate(measure)
        if (box === null) return false
        if (box.steady) break
        await sleep(50)
      }
      await click(box.x, box.y)
      await sleep(120)
      return true
    }
    /**
     * 절마다 따로 두던 손 클릭(`clickOnSel` 10벌 — 잰 좌표를 곧바로 눌렀다 · 하이드레이션도 맨 위 요소도 보지 않았다)의 자리(도구-9). 없거나 꺼진
     * 단추면 누르지 않고 false · 누르기는 `clickSelector` 의 맨 위 요소 · 한 프레임 뒤의 자리 확인(도구-7)을 거친다. 진행 중 요청은 기다리지 않는다 —
     * 옛 손 클릭도 기다리지 않았고, 끝나지 않는 요청이 있는 화면(그룹 화면)에서는 클릭마다 1.5초를 다 써 절이 6.8초 → 28.8초가 됐다. teamspace
     * 화면(7c-2)이 전체 판에서 첫 + 를 놓쳐 절 전체(22개)가 떨어진 적이 있다(#478).
     */
    const clickReady = async (sel) => {
      const ok = await evaluate(`(() => { const el = document.querySelector(${JSON.stringify(sel)}); return !!el && !el.disabled })()`)
      if (!ok) return false
      return clickSelector(sel, { settle: false })
    }
    /**
     * 누른 뒤 `until` 이 참이 될 때까지 다시 누른다 — 막 연 편집기가 살아나기 전의 클릭은 버려진다(액션 편집기의 "+ 액션" 이 그랬다 —
     * 액션이 생기지 않아 다음 단계가 없는 칸에 `focus` 를 걸고 판이 멈췄다 · HANDOFF §7).
     */
    const clickUntil = async (sel, until, tries = 5, ms = 2000) => {
      for (let i = 0; i < tries; i += 1) {
        await clickSelector(sel)
        if (await waitFor(until, ms)) return true
      }
      return false
    }
    /**
     * 그 요소에 React 가 붙기를(하이드레이션이 확정되기 — `REACT_LIVE`) 기다린다. 서버가 그린 HTML 은 먼저 서고 처리기는 나중에
     * 붙는다 — 그 전의 사건은 버려진다. 다시 하면 되는 클릭과 달리 **파일 넣기는 다시 해도 소용없다** — 같은 파일이 이미 들어 있으면
     * change 가 다시 오지 않는다(커스텀 이모지 7c-2b — #376 판 · 처리기가 받지 못해 입력에 파일이 남았다).
     */
    const waitHydrated = (sel, ms = 10000) =>
      waitFor(`(() => { const e = document.querySelector(${JSON.stringify(sel)}); return !!e && ${REACT_LIVE}(e) })()`, ms)
    /**
     * 서비스 워커가 이 화면을 맡기를 기다린다. 워커가 처음 켜지는 순간에 아직 뜨는 중이던 화면은 `clients.claim()` 이 놓친다(브라우저의 규칙 —
     * 다음 이동부터 맡는다). 절을 홀로 돌리면 첫 화면이 그럴 수 있어, 그때는 한 번 다시 연다. `sel` 은 다시 연 뒤 기다릴 것.
     */
    const swControls = async (sel) => {
      const controls = `navigator.serviceWorker.controller?.scriptURL === ${JSON.stringify(`${BASE}/sw.js`)}`
      if (await waitFor(controls, 5000)) return true
      await send('Page.reload')
      await sleep(300)
      const back = await waitFor(controls, 15000)
      await waitHydrated(sel, 15000)
      return back
    }
    /**
     * 옮기기 창의 후보를 이 절의 이름표(text)로 좁힌다 — MT-1 이후 후보는 첫 50개뿐이라, 전체 판 DB 에 페이지가 쌓이면 방금 API 로 만든 목적지가 50 밖이다.
     * 검색칸에 값 setter + input 이벤트로 넣고, 모든 후보 줄이 text 를 품을 때까지 기다린다. `{ ok, value, rows }`(진단용)를 돌려준다.
     */
    const narrowMovePicker = async (text) => {
      await waitFor(`!!document.querySelector('input[aria-label="이동할 위치 검색"]')`, 10000)
      await evaluate(`(() => {
        const el = document.querySelector('input[aria-label="이동할 위치 검색"]')
        if (!el) return
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(el, ${JSON.stringify(text)})
        el.dispatchEvent(new Event('input', { bubbles: true }))
      })()`)
      const ok = await waitFor(`(() => { const rows = [...document.querySelectorAll('[data-testid="move-to-page"]')]; return rows.length > 0 && rows.every((row) => row.textContent.includes(${JSON.stringify(text)})) })()`, 10000)
      return { ok, value: await evaluate(`document.querySelector('input[aria-label="이동할 위치 검색"]')?.value ?? null`), rows: await evaluate(`document.querySelectorAll('[data-testid="move-to-page"]').length`) }
    }
    /** 본문 안의 표(IB-1b)의 열 이름들 — 유형 글리프와 낭독용 유형 글을 뺀 글자만(평가할 식). `box` 는 작은따옴표 없는 셀렉터. */
    const inlineHeaders = (box) =>
      `[...document.querySelectorAll('${box} th[data-property-id] [data-testid="db-column-grab"]')].map((e) => [...e.childNodes].filter((n) => n.nodeType === 3).map((n) => n.data).join(''))`
    /**
     * 열 추가 폼의 relation 대상 고르기(RL-1 · FX-13) — 목록(`db-relation-target`)은 검색어가 없으면 만든 순서로 200 개까지만 담는다.
     * 전체 판 · 로컬 DB 는 데이터베이스가 200 을 넘어 새로 만든 표가 목록 밖이다 — 그래서 **목록만 보지 않고 이름으로 찾은 뒤** 본다.
     * `searchRelationTarget(query)` — 검색 칸에 쓰고, 서버가 거른 목록이 도착하기를(모든 항목이 검색어를 담거나 "맞는 것 없음" 하나) 기다린다.
     * `pickRelationTarget(name, dataSourceId)` — 이름으로 찾고 · 그 소스의 항목이 서기를 기다리고 · 고르고 · 상태에 들었는지(값) 본다(FX-12).
     * 둘 다 `{ ok, shape }` — `shape` 는 그 순간의 모양(값 · 항목 값들 · 검색어 · 상한 표시)이라 실패 글에 싣는다.
     */
    const relationTargetShape = () => evaluate(`(() => {
      const s = document.querySelector('[data-testid="db-relation-target"]')
      return JSON.stringify({ value: s?.value ?? null, options: s ? [...s.options].map((o) => o.value).slice(0, 8) : null, count: s?.options.length ?? null, disabled: s?.disabled ?? null, query: document.querySelector('[data-testid="db-relation-target-search"]')?.value ?? null, capped: !!document.querySelector('[data-testid="db-relation-target-capped"]') })
    })()`)
    const searchRelationTarget = async (query) => {
      const typed = await evaluate(`(() => {
        const input = document.querySelector('[data-testid="db-relation-target-search"]')
        if (!input) return false
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(input, ${JSON.stringify(query)})
        input.dispatchEvent(new Event('input', { bubbles: true }))
        return true
      })()`)
      if (!typed) return { ok: false, shape: await relationTargetShape() }
      const ok = await waitFor(`(() => {
        const s = document.querySelector('[data-testid="db-relation-target"]')
        if (!s) return false
        const q = ${JSON.stringify(query.toLowerCase())}
        return s.options.length > 0 && [...s.options].every((o) => o.value === '' || o.textContent.toLowerCase().includes(q)) && !(s.options.length === 1 && s.options[0].value === '' && /불러오는/.test(s.options[0].textContent))
      })()`, 20000)
      return { ok, shape: await relationTargetShape() }
    }
    const pickRelationTarget = async (name, dataSourceId) => {
      const found = await searchRelationTarget(name)
      if (!found.ok) return found
      const want = JSON.stringify(dataSourceId)
      const has = await waitFor(`[...(document.querySelector('[data-testid="db-relation-target"]')?.options ?? [])].some((o) => o.value === ${want})`, 20000)
      if (!has) return { ok: false, shape: await relationTargetShape() }
      await evaluate(`(() => {
        const s = document.querySelector('[data-testid="db-relation-target"]')
        if (s.value === ${want}) return true
        s.value = ${want}
        s.dispatchEvent(new Event('change', { bubbles: true }))
        return true
      })()`)
      const ok = await waitFor(`document.querySelector('[data-testid="db-relation-target"]')?.value === ${want}`, 20000)
      return { ok, shape: await relationTargetShape() }
    }
    /**
     * DB 실시간 절(RT-2 · RT-3 · RT-4)의 진단(FL-1) — 표의 `data-sync` 세 값이 바뀔 때마다 시각과 함께 쌓는다(`window.__syncTrace`).
     * 전체 판에서만 떨어지는 까닭이 "신호가 늦다 · 델타가 늦다 · 그리기가 늦다" 중 무엇인지 실패 글이 말하지 못했다. 문서마다 다시 부른다
     * (이동하면 사라진다). 판정에는 쓰지 않는다.
     */
    const SYNC_TRACE_JS = `(() => {
      if (window.__syncTrace) return true
      const log = (window.__syncTrace = [])
      let last
      const note = () => {
        const t = document.querySelector('[data-testid="db-table"]')
        const s = t ? [t.dataset.sync ?? '', t.dataset.syncDelta ?? '', t.dataset.syncFull ?? ''].join('/') : null
        if (s === last) return
        last = s
        log.push({ t: Date.now(), s })
        if (log.length > 40) log.shift()
      }
      note()
      new MutationObserver(note).observe(document.body, { subtree: true, childList: true, attributes: true, attributeFilter: ['data-sync', 'data-sync-delta', 'data-sync-full'] })
      return true
    })()`
    /**
     * 그 화면(`view` — 주 탭이면 `mainView`)의 지금 상태를 JSON 으로: `data-sync` 와 바뀐 때(`since` 로부터 ms) · 받은 SSE 이벤트 ·
     * 열린 구독 수 · 보이는가 · 포커스 · 그 뒤 시작한 다시 읽기 요청 · 이 절이 적어 둔 쓰기(`writes` — 쓰기 응답 시각).
     */
    const syncDiag = async (view, since, writes = []) => {
      const page = await view.evaluate(`(() => {
        const t = document.querySelector('[data-testid="db-table"]')
        return {
          sync: t ? { last: t.dataset.sync ?? null, delta: Number(t.dataset.syncDelta), full: Number(t.dataset.syncFull) } : null,
          trace: window.__syncTrace ?? null, visible: document.visibilityState, focused: document.hasFocus(), online: navigator.onLine,
        }
      })()`).catch((e) => ({ error: String(e) }))
      return JSON.stringify({
        ...page,
        trace: Array.isArray(page.trace) ? page.trace.map((l) => `${l.s} @${l.t - since}ms`).slice(-8) : null,
        streams: view.openStreams?.() ?? null,
        events: view.recentEvents(since).slice(-8),
        requests: view.recentRequests(since).filter((r) => !r.includes('/_next/')).slice(-8),
        writes: writes.map((w) => `${w.what} @${w.at - since}ms 응답 ${w.status ?? '?'} ${w.ms ?? '?'}ms`),
        sinceMs: Date.now() - since,
      })
    }
    const mainView = { evaluate: (js) => evaluate(js), recentEvents: (s) => cdp.recentEvents(s), recentRequests: (s) => cdp.recentRequests(s), openStreams: () => cdp.openStreams() }
    /**
     * 편집기에 포커스를 준 클릭 **뒤에**, 키로 선택을 바꾸기 전에 부른다. ProseMirror 의 포커스 처리기는 20ms 타이머를 걸고, 그것이 돌 때
     * DOM 의 선택이 자기가 마지막으로 읽은 것과 다르면 **자기 상태의 선택을 DOM 에 다시 쓴다**(prosemirror-view `handlers.focus`).
     * 그 사이에 누른 Shift+← 는 `selectionchange` 를 아직 읽히지 않았으면 지워진다 — 코멘트 절(F-05-07)이 부하 아래에서 0~2 글자만
     * 골랐다(#380 의 전체 판 · CPU 6배 8판 중 5). 그 타이머는 부하 아래에서 수백 ms 늦게도 돈다(재 보니 490ms) — 시간을 재지 않고
     * **순서로** 기다린다: 클릭이 끝난 뒤 페이지에 더 긴 타이머를 걸어 그것이 돌면, 먼저 만기되는 포커스 타이머는 이미 돌았다.
     */
    const afterFocusTimer = () => evaluate('new Promise((resolve) => setTimeout(resolve, 40))')
    /**
     * 누르고, 포커스 타이머가 돈 **뒤에도** 캐럿이 `find`(요소를 주는 JS 식) 안에 있는지 본다 — 아니면 다시 누른다(FX-42). 메뉴 · 막대가
     * 닫히며 돌려준 포커스의 타이머가 누른 직후에 돌면 편집기가 전의 선택을 되쓴다. 다시 누를 때는 두 번 누르기로 세지 않게 쉰다.
     */
    const clickCaret = async (x, y, find) => {
      const holds = `(() => { const el = ${find}; return !!el && el.contains(window.getSelection()?.anchorNode ?? null) && !!document.activeElement?.closest('.ProseMirror') })()`
      for (let i = 0; i < 10; i += 1) {
        await click(x, y)
        if (await waitFor(holds, 500)) {
          await afterFocusTimer()
          if (await evaluate(holds)) return true
        }
        await sleep(600)
      }
      return false
    }
    /**
     * 그 요소의 자리가 멈추기를 — 50ms 간격으로 잰 자리가 네 번 잇달아 같을 때(0.2초). 상한 `ms`. 좌표로 누르는 클릭은 잰 뒤에 줄이
     * 움직이면 다른 것을 누른다.
     */
    const waitStill = (sel, ms = 10000) => evaluate(`new Promise((resolve) => {
      const at = () => { const e = document.querySelector(${JSON.stringify(sel)}); if (!e) return null; const r = e.getBoundingClientRect(); return r.x + ',' + r.y }
      const stop = Date.now() + ${ms}
      let last = at()
      let still = 0
      const tick = () => {
        const now = at()
        still = now !== null && now === last ? still + 1 : 0
        last = now
        if (still >= 4) resolve(true)
        else if (Date.now() > stop) resolve(false)
        else setTimeout(tick, 50)
      }
      setTimeout(tick, 50)
    })`)
    /**
     * React 가 붙고 **자리까지 멈춘 뒤** — 하이드레이션은 서버의 스냅샷으로 그리고, 외부 스토어(사이드바의 펼침 · localStorage)를 읽어
     * 한 번 더 그리는 것은 그 뒤다(`useSyncExternalStore`). 그때 줄이 움직인다 — 붙은 것만 보고 좌표를 재면 움직인 뒤의 다른 줄을
     * 누른다(페이지 복제의 사이드바 ⧉ 가 아래 데이터베이스 줄을 눌렀다 — #388 의 영향 판 · HANDOFF §3.3-483).
     */
    const waitSteady = async (sel, ms = 10000) => (await waitHydrated(sel, ms)) && (await waitStill(sel, ms))
    /**
     * 그 블록의 글 끝에 캐럿을 — 글의 끝 줄을 누르고 End 를 친 뒤 **정말 끝인지** 보고, 아니면 다시 한다. 연 직후에는 End 가 먹지 않을 때가
     * 있다: 캐럿이 줄 앞에 남은 채 글을 치면 뒤 검사가 엉뚱하게 떨어진다. 블록의 글은 그 안의 첫 글 상자다 — 자식이 있어도 자기 글이다.
     * 상자의 왼쪽 끝이 아니라 **글이 그려진 자리**를 누른다(토글 · 할 일은 왼쪽 끝이 화살표 · 체크다).
     */
    const caretAtEnd = async (id) => {
      const ownText = `[...(document.querySelector('.blk-editor [data-block-id="${id}"]')?.querySelectorAll('*') ?? [])].find((e) => e.pmViewDesc?.node?.isTextblock)`
      const atEnd = `(() => { const el = ${ownText}; const s = getSelection()
        if (!el || !s.isCollapsed || !el.contains(s.focusNode) || !document.activeElement?.isContentEditable || !document.activeElement.contains(el)) return false
        const rest = document.createRange(); rest.selectNodeContents(el); rest.setStart(s.focusNode, s.focusOffset); return rest.toString() === '' })()`
      for (let i = 0; i < 10; i += 1) {
        const at = await evaluate(`(() => { const el = ${ownText}; if (!el) return null
          el.scrollIntoView({ block: 'center' }); const text = document.createRange(); text.selectNodeContents(el)
          const r = [...text.getClientRects()].filter((q) => q.width > 0).at(-1) ?? el.getBoundingClientRect()
          return { x: r.x + Math.min(4, r.width / 2), y: r.y + r.height / 2 } })()`)
        if (at) {
          await click(at.x, at.y)
          await afterFocusTimer()
          await key('End')
          await sleep(80)
          if (await evaluate(atEnd)) return true
        }
        await sleep(200)
      }
      check('전제 — 그 블록의 글 끝에 캐럿이 선다', false, `${id} · 캐럿은 「${await evaluate('getSelection().focusNode?.textContent ?? null')}」`)
      return false
    }
    /**
     * 절 하나가 끝날 때마다 다음 절에 남는 것을 거둔다 — 띄운 화면 · 화면 크기 · 미디어 흉내 · 계정의 테마 · 세션 쿠키. 그 절만 돌리면
     * 통과하고 전체 판에서만 떨어지던 절이 이것들 탓이었다(FX-34 — 어두운 테마를 남긴 CP-1 뒤의 MM-1 · 좁은 화면을 남긴 절 뒤의 BM-1).
     * 화면을 먼저 치운다 — 앞 절의 화면이 뜬 채로 쿠키를 바꾸면 그 화면이 남의 눈으로 다시 읽어 React #441 이 난다.
     */
    const leaveNoTrace = async () => {
      await send('Page.navigate', { url: 'about:blank' }).catch(() => undefined)
      await send('Emulation.clearDeviceMetricsOverride').catch(() => undefined)
      await send('Emulation.setEmulatedMedia', { media: '', features: [] }).catch(() => undefined)
      await dbQuery(`DELETE FROM setting_value WHERE user_id = $1 AND key = 'account.theme'`, [ctx.userId]).catch(() => undefined)
      await send('Network.setCookie', { name: 'nc_session', value: session, domain: 'localhost', path: '/', httpOnly: true }).catch(() => undefined)
    }
    /**
     * 판의 처음 상태로 — 예외로 끝난 절이 자기 정리(finally)를 못 했을 때, 뒤 절이 그 흔적 위에서 돌지 않게(도구-5). 열어 둔 둘째 탭(앞에
     * 남으면 주 탭이 프레임을 받지 못한다 — §3.3-456) · 붙잡아 둔 요청 · 미디어 · CPU · 네트워크 흉내 · 세션 쿠키(다른 사람으로 보던 중일
     * 수 있다) · 내려 둔 협업 서버.
     */
    const backToBaseline = async () => {
      for (const tab of tabs.splice(0)) {
        await send('Target.closeTarget', { targetId: tab.targetId }).catch(() => undefined)
        tab.ws.close()
      }
      await send('Page.bringToFront').catch(() => undefined)
      await releasePaused().catch(() => undefined)
      await send('Fetch.disable').catch(() => undefined)
      // 주소 막기(신호 · 값을 묻는 라우트 — 10n-31 · 10n-33 …)는 절이 끝에서 푼다 — 예외로 끝나면 그 줄을 지나지 못해 뒤 절까지 막힌다
      await send('Network.setBlockedURLs', { urls: [] }).catch(() => undefined)
      await send('Emulation.setCPUThrottlingRate', { rate: Math.max(1, E2E_CPU_THROTTLE) }).catch(() => undefined)
      await send('Network.emulateNetworkConditions', {
        offline: false, latency: Math.max(0, E2E_NET_LATENCY), downloadThroughput: -1, uploadThroughput: -1,
      }).catch(() => undefined)
      await restartCollab().catch(() => undefined)
      await leaveNoTrace()
    }
    /**
     * 게이트의 몸이 예외로 끝났다 — 그 절의 실패 하나로 세고, 흔적을 거두고, 다음 절로 간다(도구-5 · HANDOFF §3.3-483). 전에는 한 절의
     * 예외가 판 전체를 끝냈다 — 뒤 절이 하나도 돌지 않고 끝 줄(`N / M 통과`)도 찍히지 않았다(#307 의 5c-3a · #388 의 접근성 절).
     * 게이트의 몸은 늘 `{ try {` … `} catch (thrown) { await sectionThrew(thrown) } }` 로 감싼다 — `e2e-report.test.ts` 가
     * 실제 스크립트를 읽어 지킨다. 브라우저와의 연결이 끊긴 것만은 판을 끝낸다 — 뒤 절이 모두 같은 이유로 떨어진다.
     */
    const sectionThrew = async (thrown) => {
      if (cdp.ws.readyState !== WebSocket.OPEN) throw thrown
      check(SECTION_THREW, false, thrownDetail(thrown))
      await backToBaseline()
    }
    // 잠금 버튼은 누를 때의 글자대로 잠그거나 푼다(PUT · DELETE — 둘 다 멱등). 붙기 전의 클릭은 사라지므로 될 때까지 다시 누르되,
    // **글자가 바라는 쪽일 때만** 누른다 — 앞선 클릭의 새로고침이 늦게 와 글자가 막 바뀐 뒤에 누르면 거꾸로 돌린다(1c-2 의 전체 e2e
    // 에서 겪었다 — "잠김"이 선 채로 서버는 풀려 있었다).
    const pressLockToggle = async (label, done) => {
      for (let i = 0; i < 10; i += 1) {
        // 잠그기 단추는 페이지 메뉴("···") 안이다(디자인-2b)
        await revealInPageMenu('[data-testid="page-lock-toggle"]')
        const box = await evaluate(`(() => {
          const el = document.querySelector('[data-testid="page-lock-toggle"]')
          if (!el || el.disabled || el.textContent !== ${JSON.stringify(label)}) return null
          el.scrollIntoView({ block: 'center' })
          const r = el.getBoundingClientRect()
          return { x: r.x + r.width / 2, y: r.y + r.height / 2 }
        })()`)
        if (box) await click(box.x, box.y)
        if (await waitFor(done, 1500)) return true
      }
      return false
    }
    /**
     * 옮길 자리를 누른 뒤 — 미리보기가 한 번 더 물으면(볼 수 있는 사람이 바뀐다 · 7c-13) "옮기기"를 누른다. 묻지 않으면(곧바로
     * 옮겼거나 거부됐으면) 아무것도 하지 않는다. 뿌리를 바꾸는 이동을 누르는 절은 모두 이것을 거친다.
     */
    const confirmMoveIfAsked = async () => {
      await waitFor(`!!document.querySelector('[data-testid="move-preview-confirm"]')
        || !!document.querySelector('[data-testid="move-error"]')
        || !document.querySelector('[data-testid="move-picker"]')`, 10000)
      if (await evaluate(`!!document.querySelector('[data-testid="move-preview-confirm"]')`)) {
        await clickSelector('[data-testid="move-preview-confirm"]')
      }
    }

    // ── 여러 절이 함께 쓰는 도우미 ──
    /** 사진을 남길 폴더 — `E2E_PHOTOS=<폴더> E2E_ONLY=<절>` 로 준다. 비면(보통의 판) 사진을 찍지 않는다. */
    const photos = process.env.E2E_PHOTOS ?? ''
    /** 브라우저의 로그인을 그 세션으로 바꾼다. */
    const browseAs = (token) => send('Network.setCookie', { name: 'nc_session', value: token, domain: 'localhost', path: '/', httpOnly: true })
    /** teamspace API 의 주소. */
    const teamspacesUrl = `${BASE}/api/workspaces/${workspaceId}/teamspaces`
    /** 페이지 API 의 주소. */
    const pagesUrl = `${BASE}/api/workspaces/${workspaceId}/pages`
    /** 이 워크스페이스 API 의 주소. */
    const apiUrl = `${BASE}/api/workspaces/${workspaceId}`
    /** 이 워크스페이스의 API 를 부른다 — `{ status, body }`. 머리글을 넘기지 않으면 주인으로. */
    const api = async (method, path, body, headers = authed) => {
      const r = await fetch(`${BASE}/api/workspaces/${workspaceId}${path}`, {
        method, headers, ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      })
      return { status: r.status, body: await r.json().catch(() => null) }
    }
    /** `src/lib` 아래 모듈의 주소 — `await import(src('…'))`. */
    const src = (p) => new URL(`../src/lib/${p}`, import.meta.url).href
    /** `{ ok, value }` 에서 값을 꺼낸다. 준비가 실패했으면 던진다. */
    const must = (r, what) => {
      if (!r.ok) throw new Error(`${what} 준비 실패: ${r.reason}`)
      return r.value
    }
    /** 수화를 기다렸다가 가운데로 굴려 누른다. 페이지 메뉴 안의 단추면 메뉴를 먼저 연다. 없으면 `false`. */
    const clickOn = async (selector) => {
      await revealInPageMenu(selector)
      await waitFor(hydratedCheck(`document.querySelector(${JSON.stringify(selector)})`), 3000) // React 가 붙기 전의 클릭은 버려진다
      const p = await evaluate(`(() => {
      const e = document.querySelector(${JSON.stringify(selector)})
      if (!e) return null
      e.scrollIntoView({ block: 'center' })
      const r = e.getBoundingClientRect()
      return { x: r.x + r.width / 2, y: r.y + r.height / 2 }
    })()`)
      if (p) await click(p.x, p.y)
      return p !== null
    }
    /** `<select>` 의 값을 고른다. */
    const setSelect = (selector, value) => evaluate(`(() => {
    const s = document.querySelector(${JSON.stringify(selector)})
    if (!s) return false
    s.value = ${JSON.stringify(value)}
    s.dispatchEvent(new Event('change', { bubbles: true }))
    return true
  })()`)
    /** 1픽셀 그림을 올리고 파일 id 를 준다. */
    const uploadPixel = async () => {
      const form = new FormData()
      form.append('file', new Blob([Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64')], { type: 'image/png' }), 'emoji.png')
      return (await (await fetch(`${BASE}/api/workspaces/${workspaceId}/files`, { method: 'POST', headers: { cookie: authed.cookie, origin: BASE }, body: form })).json()).file.id
    }
    /** 검색 창에 뜬 페이지들. */
    const searchHitIds = () => evaluate(
      `[...document.querySelectorAll('[data-testid="search-hit"]')].map((e) => e.dataset.pageId)`)
    /** `fetch` 의 답을 `{ status, body }` 로. */
    const readRes = async (res) => ({ status: res.status, body: await res.json().catch(() => null) })
    /** 그 요소가 지금 있는가 — 기다리지 않는다. */
    const has = (sel) => evaluate(`!!document.querySelector(${JSON.stringify(sel)})`)
    /** 단추까지 눌리는 Enter — `key()` 는 rawKeyDown 뿐이라 단추가 눌리지 않는다. */
    const pressEnter = async () => {
      const base = { key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13, nativeVirtualKeyCode: 13 }
      await send('Input.dispatchKeyEvent', { type: 'keyDown', text: '\r', ...base })
      await send('Input.dispatchKeyEvent', { type: 'keyUp', ...base })
    }
    /** 그 요소의 글자. 없으면 `null`. */
    const textOf = (sel) => evaluate(`document.querySelector(${JSON.stringify(sel)})?.textContent ?? null`)
    /** 입력칸의 글을 모두 고르고 새로 친다. */
    const typeInto = async (sel, text) => {
      await clickSelector(sel)
      await evaluate(`(() => { const el = document.querySelector(${JSON.stringify(sel)}); el?.focus(); el?.select() })()`)
      await typeText(text)
    }
    /** 검색 창을 연다. */
    const openSearchOverlay = async () => {
      for (let i = 0; i < 6 && !(await evaluate(`!!document.querySelector('[data-testid="search-overlay"]')`)); i += 1) {
        await key('k', MOD)
        await waitFor(`!!document.querySelector('[data-testid="search-overlay"]')`, 1500)
      }
    }
    /** 문단 블록 하나. */
    const para = (text) => ({ id: randomUUID(), type: 'paragraph', title: [textRun(text)], properties: {}, format: {}, children: [] })
    /** 서버 쪽 조건이 참이 될 때까지 되묻는다. */
    const until = async (fn, ms = 8000) => {
      for (const end = Date.now() + ms; Date.now() < end; await sleep(150)) if (await fn()) return true
      return false
    }
    /** 표에 보이는 행들 — 차례대로. */
    const tableRowIds = () => evaluate(`[...document.querySelectorAll('[data-testid="db-table"] tbody tr[data-row-id]')].map((tr) => tr.dataset.rowId)`)
    /** 어두운 화면을 켜고 끈다. */
    const setDark = (on) => send('Emulation.setEmulatedMedia', { features: on ? [{ name: 'prefers-color-scheme', value: 'dark' }] : [] })
    /** 서식 있는 글의 글자만. */
    const plainText = (runs) => (Array.isArray(runs) ? runs.map((r) => r.plain_text).join('') : null)
    /** AI 대화 화면이 수화될 때까지. */
    const chatReady = () => waitFor(`document.querySelector('[data-testid="ai-chat"]')?.dataset.hydrated === 'true'`, 15000)
    /** AI 의 답이 n 개 끝날 때까지. */
    const chatSettled = (n) => waitFor(`document.querySelectorAll('[data-testid="ai-chat-message"][data-role="assistant"]:not([data-status="streaming"])').length === ${n}`, 15000)
    /** AI 대화에 묻는다. */
    const askChat = async (q) => {
      await clickSelector('[data-testid="ai-chat-input"]')
      await typeText(q)
      await waitFor(`document.querySelector('[data-testid="ai-chat-input"]')?.value === ${JSON.stringify(q)}`, 3000)
      await clickSelector('[data-testid="ai-chat-send"]')
    }
    /** 본문에 넣는 데이터베이스 블록. */
    const databaseRef = (db) => ({ id: db.id, type: 'database', title: [], properties: {}, format: {}, children: [] })
    /** 페이지를 열고 편집할 수 있을 때까지 기다린다. */
    const openPageEditor = async (page) => {
      await send('Page.navigate', { url: `${BASE}/w/${workspaceId}/${page}` })
      return waitFor(`document.querySelector('.blk-editor')?.getAttribute('contenteditable') === 'true'`, 15000)
    }
    /** 페이지를 만들고 id 를 준다. */
    const makePage = async (title) =>
      (await (await fetch(pagesUrl, { method: 'POST', headers: authed, body: JSON.stringify({ title }) })).json()).page.id
    /** 페이지를 만들고 id 를 준다 — 몸(`{ title, parentPageId, … }`)을 그대로 보낸다. */
    const createPage = async (body) => (await (await fetch(pagesUrl, { method: 'POST', headers: authed, body: JSON.stringify(body) })).json()).page.id
    /** 화면을 사진으로 남긴다 — 사진 폴더(`E2E_PHOTOS`)를 주지 않은 판에서는 아무것도 하지 않는다. */
    const snap = async (name) => {
      if (photos === '') return
      mkdirSync(photos, { recursive: true })
      await sleep(500)
      writeFileSync(join(photos, name), Buffer.from((await send('Page.captureScreenshot', { format: 'png' })).data, 'base64'))
    }
    /** 글 한 줄짜리 문단 블록의 스냅샷. */
    const paragraphOf = (id, text) => ({ id, type: 'paragraph', title: [textRun(text)], properties: {}, format: {}, children: [] })
    /** 페이지를 고친다 — 응답을 그대로 준다. */
    const patchPage = (id, body) => fetch(`${pagesUrl}/${id}`, { method: 'PATCH', headers: authed, body: JSON.stringify(body) })
    /** 그 데이터베이스의 제목 속성 id. */
    const titlePropertyOf = async (db) => (await api('GET', `/views/${db.defaultViewId}`)).body.view.columns.find((c) => c.type === 'title').propertyId
    /** 단추를 눌러 대상이 뜰 때까지 되풀이한다 — 수화 전의 클릭은 버려진다. */
    const openUntil = async (button, target) => {
      for (let i = 0; i < 6; i += 1) {
        if (await has(target)) return true
        await clickSelector(button)
        if (await waitFor(`!!document.querySelector(${JSON.stringify(target)})`, 1500)) return true
      }
      return false
    }
    /** `api` 와 같되 답의 본문만 준다. */
    const callJson = async (method, path, body) => {
      const r = await fetch(`${apiUrl}${path}`, { method, headers: authed, ...(body === undefined ? {} : { body: JSON.stringify(body) }) })
      return r.json().catch(() => null)
    }
    /** 문단 n 개 — 화면을 길게 만든다. */
    const gap = (n, word) => Array.from({ length: n }, (_, i) => para(`${word} ${i}`))

    // ── 절에 넘기는 것 — 절 파일(`e2e/sections/*.mjs`)은 여기 있는 것만 쓴다 ──
    const e2e = {
      afterFocusTimer, AI_PORT, api, apiUrl, askChat, authed, backToBaseline, BASE, block, browseAs, callJson, caretAtEnd, chatReady, chatSettled, clickCaret,
      check, click, clickOn, clickReady, clickSelector, clickText, clickUntil, COLLAB_URL, confirmMoveIfAsked, connect,
      createBareWorkspace, createDiscussion, createPage, createUser, ctx, customEmojiMentionRun, databaseRef, dateMentionRun, devtoolsPort,
      drag, E2E_CPU_THROTTLE, E2E_NET_LATENCY, email, evaluate, evaluator, failPaused, FAKE_AI_KEY, FAKE_AI_MODEL, FAKE_AI_VISION_MODEL,
      fakeAi, framesRunning, fulfillPaused, gap, has, HOOK_PORT, ids, inflightCount, inlineHeaders, inviteLinkFor, joinAs, json, key, line,
      loadPageBody, loginCodeFor, mainView, makePage, mentionTarget, MOD, move, must, narrowMovePicker, openPageEditor, openSearchOverlay,
      openTab, openUntil, order, pageErrors, pageId, pageMentionRun, pagesUrl, panelText, para, paragraphOf, patchPage, pausedCount,
      PENDING_EMPTY, PENDING_ROWS, photos, pickRelationTarget, plainText, prefetchCount, press, pressEnter, pressLockToggle, rawFetch,
      REACT_LIVE, readBody, readRes, rect, release, releasePaused, releasePausedReversed, resolveSessionContext, restartCollab, ROOT,
      rscCount, same, saveBody, savedShape, savePageBody, searchHitIds, searchRelationTarget, section, sectionIf, sectionThrew, selected,
      send, session, setDark, setSelect, settledShape, setWorkspacePlan, SHIFT, shownNoAccess, snap, src, stopCollab, swControls,
      SYNC_TRACE_JS, syncDiag, tableRowIds, tabs, teamspacesUrl, textOf, textRun, titlePropertyOf, typeInto, typeText, until, uploadPixel,
      userMentionRun, visitAsOutsider, waitFor, waitHydrated, waitSteady, waitStill, workspaceId,
      get cdp() { return cdp },
      get profile() { return profile },
      get serverOutput() { return serverOutput },
    }
    for (const run of SECTIONS) {
      const before = gatesRun
      await run(e2e)
      if (gatesRun > before) await leaveNoTrace()
    }

    section('전체')
    currentGate = null // 늘 도는 끝 절 — 떨어져도 고를 게이트가 없다(서버 오류는 난 절을 함께 찍는다)
    check('페이지에서 오류가 나지 않았다', pageErrors.length === 0,
      pageErrorNotes.map((n) => `${n.text}${n.digest ? ` · digest ${n.digest}` : ''}\n        [${n.at}]${n.server === '' ? '' : `\n        서버: ${n.server}`}`).join('\n      '))
    const serverErrors = serverOutput.split('\n').filter((l) => l.includes('⨯'))
    check('서버에서 오류가 나지 않았다', serverErrors.length === 0, [...serverErrorSections, ...serverErrors].join('\n      '))
  } finally {
    await closePool().catch(() => undefined)
    await closeValkey().catch(() => undefined)
    for (const tab of tabs) tab.ws.close()
    cdp?.ws.close()
    browser?.kill()
    server.kill()
    collab?.kill()
    await fakeAi.close().catch(() => undefined)
    if (profile) {
      // 브라우저가 파일을 막 놓는 중일 수 있다. 못 지워도 임시 폴더다.
      await sleep(300)
      try {
        rmSync(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 })
      } catch {
        /* 임시 폴더 */
      }
    }
  }
}

try {
  await main()
} catch (e) {
  console.error(`\n실행 실패: ${e instanceof Error ? e.message : e}`)
  process.exit(2)
}

if (perfRan) {
  console.log('\n측정 판(E2E_PERF) — 검사는 돌지 않았다. 숫자는 위의 [측정] 줄이다(HANDOFF §6).')
  process.exit(0)
}
const failed = results.filter((r) => !r.ok).length

// 느린 절 — 판이 35분을 어디에 쓰는지(e2e 도구 2조각). 줄일 곳은 여기서 고른다.
enterSection('(끝)')
const totalMs = timings.reduce((sum, t) => sum + t.ms, 0)
console.log(`\n느린 절 열둘 — 판 전체 ${formatSeconds(totalMs)} · 절 ${timings.length}개`)
for (const t of slowest(timings, 12)) console.log(`  ${formatSeconds(t.ms).padStart(8)}  ${t.title}`)

// 알려진 실패(§7)를 가른다 — 판마다 손으로 대조하던 것. 종료 코드는 새 실패만 본다.
const split = splitFailures(results)
if (split.known.length > 0) {
  console.log('\n알려진 실패 — HANDOFF §7 (종료 코드에 넣지 않는다):')
  for (const k of split.known) console.log(`  · ${k.result.name}\n      ${k.why}`)
}
if (split.fresh.length > 0) {
  console.log('\n새 실패:')
  for (const r of split.fresh) console.log(`  · ${r.name}  [${r.gate ?? '게이트 밖'}]`)
}
if (E2E_ONLY.length > 0) {
  console.log(`\n⚠ E2E_ONLY=${process.env.E2E_ONLY} — 게이트 ${gatesRun}개 실행 · ${gatesSkipped}개 건너뜀. 전체 판이 아니다 — 문서에 적는 숫자는 필터 없는 판의 것이다.`)
  if (gatesRun === 0) {
    console.log('E2E_ONLY 가 아무 게이트와도 맞지 않았다 — 제목 조각을 다시 보라.')
    process.exit(1)
  }
}
console.log(`\n${countsLine(split.fresh.length, split.known.length)}`)
const rerun = rerunGates(split.fresh)
if (rerun.gates.length > 0) console.log(rerunLine(rerun.gates))
if (rerun.outside > 0) console.log(`게이트 밖 실패 ${rerun.outside}개 — 늘 도는 절이라 고를 게이트가 없다(어느 판에서든 함께 돈다)`)
{
  // 구독 기다림의 비용(FL-3) — `send` 가 살아 있는 표 화면에서 구독이 열리기를 기다린 횟수 · 합 · 상한(4초)까지 간 횟수와 그 경로
  const waits = globalThis.__subWaits ?? []
  const capped = waits.filter((w) => w.capped)
  const shortPath = (p) => p.replace(/[0-9a-f]{8}-[0-9a-f-]{27}/g, '…')
  const where = [...new Set(capped.map((w) => shortPath(w.path)))].slice(0, 4).join(' · ')
  for (const w of capped) console.log(`  상한 — ${w.section} · ${shortPath(w.path)} · ${[...new Set(w.kinds)].join(',')}`)
  console.log(`구독 기다림 ${waits.length}번 · 합 ${formatSeconds(waits.reduce((sum, w) => sum + w.ms, 0))} · 상한 ${capped.length}번${where ? `(${where})` : ''}`)
}
console.log(`\n${results.length - failed} / ${results.length} 통과`)
process.exit(split.fresh.length === 0 ? 0 : 1)
