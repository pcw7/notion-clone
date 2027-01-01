/**
 * 가짜 AI 공급자 — OpenAI 호환 `POST …/chat/completions` 의 스트리밍만 (AI-1 · 시험 · e2e)
 *
 * 정본: 00-canonical-data-model.md §3.10 [보강 AI-1] ① *"시험 · CI 는 진짜 공급자를 부르지 않는다(같은 모양의 가짜 서버)"*
 *
 * DB 시험 · 라우트 시험 · e2e 러너가 같은 것을 띄운다. 답의 모양은 마지막 user 메시지에 든 표지가 고른다:
 *
 *   [slow]     0.1초마다 한 조각 · 100조각(멈추기를 볼 때 — 끊기면 `closedEarly`)
 *   [429]      429 + `Retry-After: 7` · [429reset] 429 + `x-ratelimit-reset-*` 만 · [500] 500 — 본문에 키 같은 글을 싣는다(새지 않는지 본다)
 *   [midfail]  조각 둘 뒤 스트림 안의 `error`
 *   [long]     2,000자(출력 상한을 볼 때 — `max_tokens` 를 듣지 않는다)
 *   [nodone]   `[DONE]` 없이 닫는다
 *   [md]       정해 둔 마크다운 답(`FAKE_AI_MARKDOWN` — 헤딩 · 문단 · 글머리표 · 할 일 · AI-2 의 받아들이기) — 0.06초마다 한 조각
 *   [echo]     받은 메시지들을 JSON 으로 되돌려 준다(서버가 무엇을 보냈는지 — 문맥 · 제안 글 · 자르기를 볼 때)
 *   고치기     마지막 user 메시지에 `<selection>` 이 있으면(AI-3) — 고른 글(이어서 다듬기면 `<result>` 의 앞선 결과)의 줄마다 꼴(헤딩 · 목록 ·
 *              할 일 · 인용 · 들여쓰기)을 두고 글 앞에 "고친 " 을 붙인다(코드 울타리 안은 그대로). 지시가 할 일 뽑기면 줄마다 `- [ ] 할 일: …`.
 *              0.12초마다 한 조각 · 여덟 조각(흐르는 동안을 볼 수 있게)
 *   이어 쓰기  시스템 프롬프트의 일이 이어 쓰기면(KW-1) — `이어 쓴 글: <앞 글의 마지막 줄>` · 0.12초마다 한 조각 · 네 조각
 *   번역       시스템 프롬프트가 번역 엔진이면(AI-4) — user 의 JSON 값마다 `[EN] ` 같은 언어 머리를 붙여 같은 열쇠의 JSON 으로(표지는
 *              그대로). 값에 `[dropkey]` 가 있으면 그 열쇠를 빼고 · `[badtag]` 면 꼬리표를 지운다(틀린 표지) · user 에 `[badjson]` 이면 JSON 이
 *              아닌 말. 0.05초마다 한 조각 · 네 조각(진행을 볼 수 있게)
 *   AI 블록    시스템 프롬프트가 AI 블록이면(AI-5) — `Kind:` 와 `<page>` 의 원문 줄로 요약 · 할 일 · 직접 지시의 답(`fakeAiBlockAnswer`).
 *              0.08초마다 한 조각 · 여덟 조각(흐르는 미리보기를 볼 수 있게) · `[echo]` 가 먼저다
 *   자동 채우기 시스템 프롬프트가 자동 채우기면(AF-1) — `Kind:` 로 칸의 한 줄(`fakeAutofillAnswer`) · 0.06초마다 한 조각 · 네 조각 · `[echo]` 가 먼저다.
 *              값을 고르는 칸(`Output:` 줄 · AF-3)은 페이지에 `[answer=…]` 가 있으면 그 글을 그대로(`;` 는 줄바꿈 — 없는 옵션 · 주입 · 태그 수를 볼
 *              때) · 없으면 선택은 페이지에 이름이 든 옵션(하나 / 다중은 모두) · 숫자는 페이지의 첫 수 · 날짜는 첫 `YYYY-MM-DD` · 없으면 NONE.
 *              에이전트(`Kind: agent` · AF-4)는 `<targets>` 의 대상마다 값을 지은 JSON 객체(`fakeAgentAnswer` · `[agent=…=agent]` 면 그 글)
 *   조사 확장  시스템 프롬프트가 `You expand a research question` 이면(RS-1) — 질문의 낱말로 `{"queries":[…]}`(`fakeResearchExpandAnswer` · `[bad]` 는
 *              JSON 아님 · `[none]` 은 빈 배열 · `[fence]` · `[many]`). 종합은 보통의 대화 답(`가짜 답: …`)이다
 *   [429once]  처음 보는 그 요청만 429 + `Retry-After: 1`(같은 요청을 다시 보내면 답한다 — 바쁨 뒤 다시 시도를 볼 때)
 *   그 밖      `가짜 답: <질문>` — 세 조각 + (요청했으면) 사용량 조각 + `[DONE]`
 *
 * 키가 `Bearer ${FAKE_AI_KEY}` 가 아니면 401. 받은 요청은 `requests` 에 쌓인다(키 · 본문 · 도중에 끊겼는가 · 받은 그림).
 *
 * 그림(FI-3) — user 메시지의 `content` 가 부분 목록이면(OpenAI 호환 멀티모달) 글 부분을 줄바꿈으로 이어 질문으로 읽고(그림의 표지
 * `[n] (image) 이름` 도 글이라 `가짜 답: …` 이 그 번호를 인용한다) `image_url` 의 주소를 `images` 에 적는다. 그림을 받은 요청의 모델이
 * `FAKE_AI_VISION_MODEL` 이 아니면 400(진짜 공급자가 글 모델에 그림을 보내면 거절하는 것처럼 — 본문에 비밀 같은 글).
 *
 * `GET /models`(AI-7) — `FAKE_AI_MODEL_LIST`(채팅 모델 둘 + 걸러야 할 것들 — 받아쓰기 · 말하기 · 안전 분류 · 임베딩 · 내린 모델). 부른 수는
 * `modelListCalls`.
 */

import { createServer, type IncomingMessage, type ServerResponse } from 'node:http'
import type { AddressInfo } from 'node:net'

export const FAKE_AI_KEY = 'fake-ai-key-for-tests'
export const FAKE_AI_MODEL = 'fake-model'
/** 목록의 둘째 채팅 모델(AI-7 — 소유자가 더하는 것). */
export const FAKE_AI_MODEL_LARGE = 'fake-model-large'
/** 그림을 읽는 모델(FI-3 · `AI_VISION_MODEL`) — 그림을 받는 것은 이 모델뿐이다(목록에는 없다 — 운영자가 정하는 것). */
export const FAKE_AI_VISION_MODEL = 'fake-vision-model'
/** `GET /models` 의 `data` — 채팅 모델은 `FAKE_AI_MODEL` · `FAKE_AI_MODEL_LARGE` 뿐이다. */
export const FAKE_AI_MODEL_LIST = [
  { id: FAKE_AI_MODEL, object: 'model', owned_by: 'fake', active: true },
  { id: FAKE_AI_MODEL_LARGE, object: 'model', owned_by: 'fake', active: true },
  { id: 'whisper-large-v3', object: 'model', owned_by: 'fake', active: true },
  { id: 'playai-tts', object: 'model', owned_by: 'fake', active: true },
  { id: 'meta-llama/llama-guard-4-12b', object: 'model', owned_by: 'fake', active: true },
  { id: 'text-embedding-3-small', object: 'model', owned_by: 'fake' },
  { id: 'fake-model-retired', object: 'model', owned_by: 'fake', active: false },
] as const
/** 실패 응답의 본문에 싣는 글 — 이것이 사람에게 닿으면 공급자의 말이 샌 것이다. */
export const FAKE_AI_SECRET_BODY = 'provider-secret-detail sk-live-should-not-leak'

export type FakeAiRequest = {
  readonly authorization: string | null
  readonly body: Record<string, unknown>
  /** 다 보내기 전에 연결이 닫혔다(멈추기 · 출력 상한). */
  closedEarly: boolean
  /** 받은 그림(FI-3) — user 메시지의 `image_url` 주소(차례대로 · `data:<mime>;base64,…`). */
  readonly images: readonly string[]
}

/** 메시지의 `content` 의 글 — 글이면 그대로 · 부분 목록이면 글 부분을 줄바꿈으로 잇는다(FI-3). */
function contentText(content: unknown): string | null {
  if (typeof content === 'string') return content
  if (!Array.isArray(content)) return null
  return content.flatMap((p: { type?: unknown; text?: unknown }) => (p?.type === 'text' && typeof p.text === 'string' ? [p.text] : [])).join('\n')
}

/** 받은 그림의 주소(FI-3) — 모든 메시지의 `image_url` 부분. */
function imagesOf(body: Record<string, unknown>): string[] {
  const messages = Array.isArray(body.messages) ? body.messages : []
  return messages.flatMap((m: { content?: unknown }) =>
    Array.isArray(m?.content)
      ? m.content.flatMap((p: { type?: unknown; image_url?: { url?: unknown } }) =>
          p?.type === 'image_url' && typeof p.image_url?.url === 'string' ? [p.image_url.url] : [],
        )
      : [],
  )
}

export type FakeAiProvider = {
  /** `AI_BASE_URL` 에 넣을 주소 — `http://127.0.0.1:<port>/v1`. */
  readonly baseUrl: string
  readonly requests: FakeAiRequest[]
  /** `GET /models` 를 받은 수(AI-7 — 캐시를 볼 때). */
  readonly modelListCalls: () => number
  close(): Promise<void>
}

/** 보통의 답 — 질문을 되돌려 준다. */
export const fakeAnswer = (prompt: string): string => `가짜 답: ${prompt}`

/** 이 구조를 데이터베이스 만들기(BA-1)의 기본 답으로 낸다 — 선택 · 날짜 · 체크박스 속성 · 표 · 보드 · 캘린더 뷰. */
export const FAKE_AI_BUILD_SPEC = {
  name: '프로젝트 관리',
  icon: '📋',
  properties: [
    { name: '작업', type: 'title' },
    { name: '상태', type: 'select', options: [{ name: '할 일', color: 'gray' }, { name: '진행 중', color: 'blue' }, { name: '완료', color: 'green' }] },
    { name: '마감일', type: 'date' },
    { name: '완료 여부', type: 'checkbox' },
  ],
  views: [
    { name: '전체', type: 'table' },
    { name: '상태별', type: 'board', groupBy: '상태' },
    { name: '일정', type: 'calendar', dateProperty: '마감일' },
  ],
} as const

/**
 * 데이터베이스 만들기(BA-1)의 답 — 시스템 프롬프트가 `You design a database` 로 시작할 때. 기본은 결정적인 구조(`FAKE_AI_BUILD_SPEC`) 하나의 JSON ·
 * `[formula]` 는 수식 · 관계 속성을 섞는다(빠지는지 보려고) · `[bad]` 는 JSON 이 아닌 글 · `[fence]` 는 ```json 울타리와 앞뒤 글.
 */
export function fakeBuildAnswer(prompt: string): string {
  if (prompt.includes('[bad]')) return '죄송합니다. 지금은 그런 데이터베이스를 설계할 수 없습니다.'
  const spec = prompt.includes('[formula]')
    ? { ...FAKE_AI_BUILD_SPEC, properties: [...FAKE_AI_BUILD_SPEC.properties, { name: '점수', type: 'formula' }, { name: '관련 작업', type: 'relation' }] }
    : FAKE_AI_BUILD_SPEC
  const json = JSON.stringify(spec)
  return prompt.includes('[fence]') ? `다음은 제안입니다.\n\`\`\`json\n${json}\n\`\`\`\n확인해 주세요.` : json
}

/**
 * 데이터베이스 더하기(BA-3)의 답 — 시스템 프롬프트가 `You extend an existing database` 로 시작할 때. 사용자 메시지의 `<existing>` 에서 **있는 제목 아닌 속성 하나**의 이름을
 * 읽어 그 이름을 다른 타입(checkbox)으로 다시 낸다(정규화가 빼는지 보려고). 기본은 새 속성 둘(select 하나 · date 하나) + 그 date 로 캘린더 뷰 하나 + 그 있는 이름 하나 ·
 * `[bad]` 는 JSON 이 아닌 글 · `[nothing]` 은 있는 이름뿐.
 */
export const FAKE_AI_EXTEND_NEW = { select: '우선순위', date: '시작일', view: '시작일 캘린더' } as const

export function fakeExtendAnswer(prompt: string): string {
  if (prompt.includes('[bad]')) return '죄송합니다. 지금은 더할 수 없습니다.'
  const block = /Properties:\n([\s\S]*?)\nViews:/.exec(prompt)?.[1] ?? ''
  const existingName = /^- (.+?) \((?!title\))[a-z_]+/m.exec(block)?.[1] ?? '이름'
  const clash = { name: existingName, type: 'checkbox' }
  if (prompt.includes('[nothing]')) return JSON.stringify({ properties: [clash], views: [] })
  return JSON.stringify({
    properties: [
      { name: FAKE_AI_EXTEND_NEW.select, type: 'select', options: [{ name: '높음', color: 'red' }, { name: '보통', color: 'yellow' }, { name: '낮음', color: 'gray' }] },
      { name: FAKE_AI_EXTEND_NEW.date, type: 'date' },
      clash,
    ],
    views: [{ name: FAKE_AI_EXTEND_NEW.view, type: 'calendar', dateProperty: FAKE_AI_EXTEND_NEW.date }],
  })
}

/**
 * 조사의 질의 확장(RS-1)의 답 — 시스템 프롬프트가 `You expand a research question` 으로 시작할 때. 기본은 질문의 낱말(두 글자 이상 · 표지 `[…]` 는 뺀다)을
 * 하나씩 질의로 낸 `{"queries": […]}`(넷까지 · 셋이 안 되면 `<낱말> 정리` 로 채운다 — 결정적이다) · `[bad]` 는 JSON 이 아닌 글 · `[none]` 은 빈 배열 ·
 * `[fence]` 는 ```json 울타리와 앞뒤 글 · `[many]` 는 질의 일곱 개(다섯만 쓰는지 본다).
 */
export function fakeResearchExpandAnswer(prompt: string): string {
  if (prompt.includes('[bad]')) return '죄송합니다. 지금은 질문을 나눌 수 없습니다.'
  if (prompt.includes('[none]')) return JSON.stringify({ queries: [] })
  const words = [...new Set(prompt.replace(/\[[^\]]*\]/g, ' ').split(/\s+/).filter((w) => [...w].length >= 2))]
  const queries = prompt.includes('[many]') ? Array.from({ length: 7 }, (_, i) => `질의${i + 1}`) : words.slice(0, 4)
  for (let i = 0; queries.length < 3 && i < 3; i += 1) queries.push(`${words[0] ?? '조사'} 정리${i === 0 ? '' : i}`)
  const json = JSON.stringify({ queries })
  return prompt.includes('[fence]') ? `다음은 질의입니다.\n\`\`\`json\n${json}\n\`\`\`` : json
}

/** `[md]` 의 답 — 블록으로 옮기면 heading_2 · paragraph · bulleted ×2 · paragraph · to_do 다. */
export const FAKE_AI_MARKDOWN = '## 회의 요약\n\n오늘 정한 것입니다.\n\n- 첫째 안건\n- 둘째 안건\n\n다음 할 일:\n\n- [ ] 다음 회의 잡기\n'

/** 고치기(AI-3)의 답 — 줄마다 꼴을 두고 글 앞에 "고친 "(할 일 뽑기면 `- [ ] 할 일: …`). 코드 울타리 안 · 빈 줄은 그대로. */
export function fakeEditAnswer(source: string, actionItems: boolean): string {
  const MARK = /^(\s*(?:#{1,3} |- \[[ x]\] |- |\d+\. |> )?)(.*)$/
  let inCode = false
  const out: string[] = []
  for (const line of source.split('\n')) {
    if (line.trimStart().startsWith('```')) {
      inCode = !inCode
      if (!actionItems) out.push(line)
      continue
    }
    if (actionItems) {
      const text = inCode ? line.trim() : (MARK.exec(line)?.[2] ?? line).trim()
      if (text !== '') out.push(`- [ ] 할 일: ${text}`)
      continue
    }
    const m = MARK.exec(line)
    out.push(inCode || line.trim() === '' || m === null ? line : `${m[1]}고친 ${m[2]}`)
  }
  return out.join('\n')
}

/** 마지막 user 메시지의 고치기 — 고른 글(이어서 다듬기면 앞선 결과). 아니면 null. */
function editSourceOf(prompt: string): string | null {
  const result = /<result>\n([\s\S]*?)\n<\/result>/.exec(prompt)
  if (result) return result[1]!
  return /<selection>\n([\s\S]*?)\n<\/selection>/.exec(prompt)?.[1] ?? null
}

/** 번역(AI-4)의 언어 머리 — 프롬프트의 언어 이름 → `[EN] ` 같은 머리. */
const TRANSLATE_PREFIX: Readonly<Record<string, string>> = {
  English: 'EN',
  Korean: 'KO',
  Japanese: 'JA',
  'Simplified Chinese': 'ZH',
  Spanish: 'ES',
  French: 'FR',
  German: 'DE',
}

/** 번역의 답 — 값마다 언어 머리를 붙인 같은 열쇠의 JSON(머리말의 표지). */
export function fakeTranslateAnswer(user: string, system: string): string {
  const name = /Translate every value into ([^.\n]+)\./.exec(system)?.[1] ?? 'English'
  const head = `[${TRANSLATE_PREFIX[name] ?? name}] `
  if (user.includes('[badjson]')) return '번역할 수 없습니다.'
  let values: unknown
  try {
    values = JSON.parse(user)
  } catch {
    return '{}'
  }
  const out: Record<string, string> = {}
  for (const [key, value] of Object.entries(typeof values === 'object' && values !== null ? values : {})) {
    if (typeof value !== 'string' || value.includes('[dropkey]')) continue
    out[key] = head + (value.includes('[badtag]') ? value.replace(/<\/?t\d+>/g, '') : value)
  }
  return JSON.stringify(out)
}

/**
 * AI 블록(AI-5)의 답 — 시스템 프롬프트의 `Kind:` 와 user 의 `<page>` 원문 줄(제목 줄 · "…" 빼고)로 짓는다. 요약은 `- 요약: 줄`(셋까지),
 * 할 일은 `- [ ] 할 일: 줄`(다섯까지), 직접 지시는 `지시: …` 문단 + `- 줄`(셋까지). 줄의 마크다운 머리(`#` · `- [ ]` · `-` · `1.` · `>`)는 뗀다.
 */
export function fakeAiBlockAnswer(user: string, system: string): string {
  const kind = /^Kind: (\w+)/m.exec(system)?.[1] ?? 'summary'
  const page = /<page>\n([\s\S]*?)\n<\/page>/.exec(user)?.[1] ?? ''
  const lines = page
    .split('\n')
    .slice(1)
    .map((l) => l.replace(/^\s*(?:#{1,3} |- \[[ x]\] |- |\d+\. |> )?/, '').trim())
    .filter((l) => l !== '' && l !== '…')
  if (kind === 'action_items') return lines.slice(0, 5).map((l) => `- [ ] 할 일: ${l}`).join('\n')
  if (kind === 'custom') {
    const instruction = /<instruction>\n([\s\S]*?)\n<\/instruction>/.exec(user)?.[1] ?? ''
    return [`지시: ${instruction}`, '', ...lines.slice(0, 3).map((l) => `- ${l}`)].join('\n')
  }
  return lines.slice(0, 3).map((l) => `- 요약: ${l}`).join('\n')
}

/**
 * AI 자동 채우기(AF-1)의 답 — 시스템 프롬프트의 `Kind:` 로 짓는다. 요약은 `요약: <제목>`(본문 첫 줄이 있으면 ` / <첫 줄>`) · 핵심 정보는
 * `핵심: <첫 속성 줄>`(없으면 제목) · 직접 지시는 `지시(<지시>): <제목>` · 번역은 `[EN] <글>` 같은 언어 머리 + `<text>` 의 글.
 */
export function fakeAutofillAnswer(user: string, system: string): string {
  const kind = /^Kind: (\w+)/m.exec(system)?.[1] ?? 'summary'
  if (kind === 'agent') return fakeAgentAnswer(user)
  const output = /^Output: (\w+)/m.exec(system)?.[1] ?? null
  if (output !== null) return fakeTypedAnswer(user, output)
  if (kind === 'translate') {
    const name = /into ([^.\n]+)\. Output only/.exec(system)?.[1] ?? 'English'
    return `[${TRANSLATE_PREFIX[name] ?? name}] ${/<text>\n([\s\S]*?)\n<\/text>/.exec(user)?.[1] ?? ''}`
  }
  const page = /<page>\n([\s\S]*?)\n<\/page>/.exec(user)?.[1] ?? ''
  const title = /^Title: (.*)$/m.exec(page)?.[1] ?? ''
  const body = page.split('\nBody:\n')[1]?.split('\n').find((l) => l.trim() !== '' && l !== '…') ?? null
  if (kind === 'key_info') return `핵심: ${/^Properties:\n- (.*)$/m.exec(page)?.[1] ?? title}`
  if (kind === 'custom') return `지시(${/<instruction>\n([\s\S]*?)\n<\/instruction>/.exec(user)?.[1] ?? ''}): ${title}`
  return body === null ? `요약: ${title}` : `요약: ${title} / ${body}`
}

/** 값을 고르는 칸의 답(AF-3 — 머리말). 페이지(`<page>`)만 본다 — 옵션 목록 · 속성 이름은 고를 거리일 뿐이다. */
function fakeTypedAnswer(user: string, output: string): string {
  const page = /<page>\n([\s\S]*?)\n<\/page>/.exec(user)?.[1] ?? ''
  const forced = /\[answer=([^\]]*)\]/.exec(page)
  if (forced !== null) return forced[1]!.replace(/;/g, '\n')
  if (output === 'select' || output === 'multi_select') {
    const options = (/<options>\n([\s\S]*?)\n<\/options>/.exec(user)?.[1] ?? '').split('\n').filter((o) => o !== '')
    const hits = options.filter((o) => page.toLowerCase().includes(o.toLowerCase()))
    if (hits.length === 0) return 'NONE'
    return output === 'select' ? hits[0]! : hits.join('\n')
  }
  if (output === 'date') return /\d{4}-\d{2}-\d{2}/.exec(page)?.[0] ?? 'NONE'
  return /-?\d+(?:\.\d+)?/.exec(page.replace(/\d{4}-\d{2}-\d{2}/g, ''))?.[0] ?? 'NONE'
}

/**
 * 에이전트(AF-4)의 답 — `<targets>` 의 대상마다(JSON 한 줄) 값을 지어 JSON 객체 하나로. 페이지에 `[agent=…=agent]` 가 있으면 그 글을 그대로
 * (모양이 틀린 답 · 없는 옵션 · 주입을 볼 때). 아니면 텍스트는 `에이전트(<이름>): <제목>` · 선택은 페이지에 이름이 든 옵션(없으면 null — 다중은
 * 모두) · 숫자는 페이지의 첫 수(날짜 빼고) · 날짜는 첫 `YYYY-MM-DD`(없으면 null).
 */
function fakeAgentAnswer(user: string): string {
  const page = /<page>\n([\s\S]*?)\n<\/page>/.exec(user)?.[1] ?? ''
  const forced = /\[agent=([\s\S]*?)=agent\]/.exec(page)
  if (forced !== null) return forced[1]!
  const title = /^Title: (.*)$/m.exec(page)?.[1] ?? ''
  const targets = (/<targets>\n([\s\S]*?)\n<\/targets>/.exec(user)?.[1] ?? '').split('\n').flatMap((line) => {
    try {
      return [JSON.parse(line) as { key: string; name: string; type: string; options?: string[] }]
    } catch {
      return []
    }
  })
  const out: Record<string, unknown> = {}
  for (const t of targets) {
    if (t.type === 'text') out[t.key] = `에이전트(${t.name}): ${title}`
    else if (t.type === 'select' || t.type === 'multi_select') {
      const hits = (t.options ?? []).filter((o) => page.toLowerCase().includes(o.toLowerCase()))
      out[t.key] = hits.length === 0 ? null : t.type === 'select' ? hits[0] : hits
    } else if (t.type === 'date') out[t.key] = /\d{4}-\d{2}-\d{2}/.exec(page)?.[0] ?? null
    else {
      const n = /-?\d+(?:\.\d+)?/.exec(page.replace(/\d{4}-\d{2}-\d{2}/g, ''))?.[0]
      out[t.key] = n === undefined ? null : Number(n)
    }
  }
  return JSON.stringify(out)
}

/** `[429once]` 가 이미 한 번 막은 요청. */
const refusedOnce = new Set<string>()

function systemTextOf(body: Record<string, unknown>): string {
  const messages = Array.isArray(body.messages) ? body.messages : []
  const m = messages[0] as { role?: unknown; content?: unknown } | undefined
  return m?.role === 'system' && typeof m.content === 'string' ? m.content : ''
}

/** 글을 n 조각으로(글자 단위). */
function piecesOf(text: string, n: number): string[] {
  const size = Math.ceil(text.length / n)
  return Array.from({ length: n }, (_, i) => text.slice(i * size, (i + 1) * size)).filter((s) => s !== '')
}

/** 답을 세 조각으로(가운데에서 한국어 글자가 갈려도 된다 — 조각은 글자 단위다). */
export function fakeChunks(text: string): string[] {
  const a = Math.ceil(text.length / 3)
  return [text.slice(0, a), text.slice(a, a * 2), text.slice(a * 2)].filter((s) => s !== '')
}

const chunkJson = (model: string, delta: Record<string, unknown>, finishReason: string | null) =>
  JSON.stringify({ id: 'chatcmpl-fake', object: 'chat.completion.chunk', created: 0, model, choices: [{ index: 0, delta, finish_reason: finishReason }] })

async function readBody(req: IncomingMessage): Promise<Record<string, unknown>> {
  const parts: Buffer[] = []
  for await (const part of req) parts.push(part as Buffer)
  try {
    const json = JSON.parse(Buffer.concat(parts).toString('utf8')) as unknown
    return typeof json === 'object' && json !== null ? (json as Record<string, unknown>) : {}
  } catch {
    return {}
  }
}

function lastUserText(body: Record<string, unknown>): string {
  const messages = Array.isArray(body.messages) ? body.messages : []
  for (let i = messages.length - 1; i >= 0; i -= 1) {
    const m = messages[i] as { role?: unknown; content?: unknown }
    const text = m?.role === 'user' ? contentText(m.content) : null
    if (text !== null) return text
  }
  return ''
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))

async function handle(req: IncomingMessage, res: ServerResponse, record: FakeAiRequest): Promise<void> {
  if (record.authorization !== `Bearer ${FAKE_AI_KEY}`) {
    res.writeHead(401, { 'content-type': 'application/json' }).end(JSON.stringify({ error: { message: FAKE_AI_SECRET_BODY } }))
    return
  }
  const prompt = lastUserText(record.body)
  const model = typeof record.body.model === 'string' ? record.body.model : FAKE_AI_MODEL
  // 그림(FI-3) — 그림을 읽는 모델이 아니면 거절한다(진짜 공급자의 글 모델처럼)
  if (record.images.length > 0 && model !== FAKE_AI_VISION_MODEL) {
    res.writeHead(400, { 'content-type': 'application/json' }).end(JSON.stringify({ error: { message: FAKE_AI_SECRET_BODY } }))
    return
  }
  // Groq 무료 등급의 429 머리 — Retry-After(초) 와 계속 차오르는 양동이의 reset(`1m26.4s`). [429reset] 은 Retry-After 없이
  const limitHeaders: Record<string, Record<string, string>> = {
    '[429reset]': { 'x-ratelimit-reset-requests': '1m26.4s', 'x-ratelimit-reset-tokens': '7.66s' },
    '[429]': { 'retry-after': '7', 'x-ratelimit-reset-requests': '1m26.4s' },
    '[500]': {},
  }
  if (prompt.includes('[429once]') && !refusedOnce.has(prompt)) {
    refusedOnce.add(prompt)
    res.writeHead(429, { 'content-type': 'application/json', 'retry-after': '1' }).end(JSON.stringify({ error: { message: FAKE_AI_SECRET_BODY } }))
    return
  }
  for (const [mark, extra] of Object.entries(limitHeaders)) {
    if (prompt.includes(mark)) {
      res.writeHead(mark === '[500]' ? 500 : 429, { 'content-type': 'application/json', ...extra }).end(JSON.stringify({ error: { message: FAKE_AI_SECRET_BODY } }))
      return
    }
  }

  res.on('close', () => {
    if (!res.writableEnded) record.closedEarly = true
  })
  res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-cache' })
  const send = (data: string) => {
    if (!res.destroyed) res.write(`data: ${data}\n\n`)
  }

  let pieces: string[]
  let delay = 0
  if (prompt.includes('[slow]')) {
    pieces = Array.from({ length: 100 }, (_, i) => `조각${i} `)
    delay = 100
  } else if (prompt.includes('[long]')) {
    pieces = Array.from({ length: 20 }, (_, i) => String(i % 10).repeat(100))
  } else if (prompt.includes('[md]')) {
    pieces = piecesOf(FAKE_AI_MARKDOWN, 8)
    delay = 60
  } else if (/^You are a translation engine/.test(systemTextOf(record.body))) {
    pieces = piecesOf(fakeTranslateAnswer(prompt, systemTextOf(record.body)), 4)
    delay = 50
  } else if (prompt.includes('[echo]')) {
    pieces = piecesOf(JSON.stringify(record.body.messages ?? null), 3)
  } else if (/^You extend an existing database/.test(systemTextOf(record.body))) {
    pieces = piecesOf(fakeExtendAnswer(prompt), 6)
    delay = 30
  } else if (/^You design a database/.test(systemTextOf(record.body))) {
    pieces = piecesOf(fakeBuildAnswer(prompt), 6)
    delay = 30
  } else if (/^You expand a research question/.test(systemTextOf(record.body))) {
    pieces = piecesOf(fakeResearchExpandAnswer(prompt), 3)
    delay = 20
  } else if (/^You fill (?:one property|several properties)/.test(systemTextOf(record.body))) {
    pieces = piecesOf(fakeAutofillAnswer(prompt, systemTextOf(record.body)), 4)
    delay = 60
  } else if (/^You write the content of an AI block/.test(systemTextOf(record.body))) {
    pieces = piecesOf(fakeAiBlockAnswer(prompt, systemTextOf(record.body)), 8)
    delay = 80
  } else if (/^Task: continue writing/m.test(systemTextOf(record.body))) {
    // 이어 쓰기(KW-1) — 앞 글의 마지막 줄을 받아 한 문단
    const last = (editSourceOf(prompt) ?? '').split('\n').filter((line) => line.trim() !== '').at(-1) ?? ''
    pieces = piecesOf(`이어 쓴 글: ${last.replace(/^\s*(?:#{1,3} |- \[[ x]\] |- |\d+\. |> )/, '')}`, 4)
    delay = 120
  } else if (editSourceOf(prompt) !== null) {
    pieces = piecesOf(fakeEditAnswer(editSourceOf(prompt)!, /action items/i.test(systemTextOf(record.body))), 8)
    delay = 120
  } else {
    pieces = fakeChunks(fakeAnswer(prompt))
  }

  for (const [i, piece] of pieces.entries()) {
    if (res.destroyed) return
    if (prompt.includes('[midfail]') && i === 2) {
      send(JSON.stringify({ error: { message: FAKE_AI_SECRET_BODY } }))
      res.end()
      return
    }
    send(chunkJson(model, i === 0 ? { role: 'assistant', content: piece } : { content: piece }, null))
    if (delay > 0) await sleep(delay)
  }
  if (res.destroyed) return
  send(chunkJson(model, {}, 'stop'))
  const options = record.body.stream_options as { include_usage?: unknown } | undefined
  if (options?.include_usage === true) {
    const input = Math.ceil(prompt.length / 4)
    send(JSON.stringify({ id: 'chatcmpl-fake', object: 'chat.completion.chunk', choices: [], usage: { prompt_tokens: input, completion_tokens: pieces.length, total_tokens: input + pieces.length } }))
  }
  if (!prompt.includes('[nodone]')) send('[DONE]')
  res.end()
}

/** 띄운다 — 포트를 주지 않으면 빈 포트. */
export async function startFakeAiProvider(options: { readonly port?: number } = {}): Promise<FakeAiProvider> {
  const requests: FakeAiRequest[] = []
  let modelLists = 0
  const server = createServer((req, res) => {
    if (req.method === 'GET' && (req.url ?? '').endsWith('/models')) {
      modelLists += 1
      if (req.headers.authorization !== `Bearer ${FAKE_AI_KEY}`) {
        res.writeHead(401, { 'content-type': 'application/json' }).end(JSON.stringify({ error: { message: FAKE_AI_SECRET_BODY } }))
        return
      }
      res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ object: 'list', data: FAKE_AI_MODEL_LIST }))
      return
    }
    if (req.method !== 'POST' || !(req.url ?? '').endsWith('/chat/completions')) {
      res.writeHead(404).end()
      return
    }
    void (async () => {
      const body = await readBody(req)
      const record: FakeAiRequest = { authorization: req.headers.authorization ?? null, body, closedEarly: false, images: imagesOf(body) }
      requests.push(record)
      await handle(req, res, record)
    })().catch(() => {
      if (!res.headersSent) res.writeHead(500)
      res.end()
    })
  })
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject)
    server.listen(options.port ?? 0, '127.0.0.1', () => resolve())
  })
  const { port } = server.address() as AddressInfo
  return {
    baseUrl: `http://127.0.0.1:${port}/v1`,
    requests,
    modelListCalls: () => modelLists,
    close: () =>
      new Promise<void>((resolve) => {
        server.closeAllConnections()
        server.close(() => resolve())
      }),
  }
}
