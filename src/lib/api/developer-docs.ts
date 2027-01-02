/**
 * 개발자 문서의 내용 — 오류 코드 · 제한 · 예제 · 노션과 다른 점 (API-6 · F-09-15 · 순수)
 *
 * 정본: 00-canonical-data-model.md §3.1 [보강 API-1] ① ~ ⑭ · 09-api-integrations.md F-09-05 · F-09-08 · F-09-15
 *
 * 숫자는 규약의 상수에서 읽는다(손으로 적은 숫자가 코드와 어긋나지 않게) — 요청 제한 · 본문 · 쪽 크기 · 블록 · 질의 상한 · 토큰 수 · 만료.
 * 오류 코드 표는 `ApiErrorCode` 의 모든 값을 가져야 한다(`satisfies` — 코드를 더하면 여기서 타입이 막는다). 화면은 `app/developers/page.tsx`.
 */

import { MAX_QUERY_PAGINATION } from '../database/limits.ts'
import { MAX_UPLOAD_BYTES } from '../file/limits.ts'
import { API_MAX_BLOCKS, API_MAX_CHILDREN, API_MAX_NESTING } from './block-json.ts'
import { FILE_UPLOAD_TTL_SECONDS } from './file-upload-object.ts'
import { FILE_URL_TTL_SECONDS } from './file-url.ts'
import { API_TOKEN_DEFAULT_EXPIRY_DAYS, API_TOKEN_EXPIRY_DAYS, API_TOKEN_MAX_LIVE, API_WEBHOOK_STOPPED_DAYS } from './token-format.ts'
import { API_MAX_BODY_BYTES, API_MAX_PAGE_SIZE, API_RATE_RULE, NOTION_VERSION, type ApiErrorCode } from './v1-protocol.ts'

export { NOTION_VERSION }

/** 화면의 숫자 — 천 단위 쉼표. */
const n = (value: number): string => value.toLocaleString('en-US')

/** 만료 고르개의 말 — 일수와 "없음"(설정의 고르개와 같은 차례). */
export function expiryChoices(): string {
  const days = [...API_TOKEN_EXPIRY_DAYS].map((d) => (d === 365 ? '1년' : `${d}일`))
  const fallback = API_TOKEN_DEFAULT_EXPIRY_DAYS === 365 ? '1년' : `${API_TOKEN_DEFAULT_EXPIRY_DAYS}일`
  return `${days.join(' · ')} · 없음(기본 ${fallback})`
}

export const LIMITS: readonly { readonly name: string; readonly value: string; readonly note: string }[] = [
  {
    name: '요청 수',
    value: `토큰마다 평균 초당 ${API_RATE_RULE.limit / API_RATE_RULE.windowSeconds}번`,
    note: `${API_RATE_RULE.windowSeconds}초에 ${API_RATE_RULE.limit}번까지 받는다(짧은 몰림은 괜찮다). 넘으면 429 rate_limited 와 Retry-After(초) — 공식 SDK 는 그만큼 기다렸다 다시 보낸다.`,
  },
  { name: '요청 본문', value: `${API_MAX_BODY_BYTES / 1024}KB`, note: '넘으면 400 validation_error.' },
  { name: '한 쪽의 크기', value: `page_size 최대 ${API_MAX_PAGE_SIZE}`, note: `주지 않으면 ${API_MAX_PAGE_SIZE}. 넘으면 400.` },
  {
    name: '블록 쓰기',
    value: `한 요청에 ${n(API_MAX_BLOCKS)}개`,
    note: `children 배열 하나에 ${API_MAX_CHILDREN}개 · ${API_MAX_NESTING}단까지 중첩.`,
  },
  {
    name: '질의 한 번',
    value: `${n(MAX_QUERY_PAGINATION)}행`,
    note: '커서로 넘겨 받을 수 있는 행의 상한. 닿으면 응답의 request_status 가 incomplete — created_time 으로 범위를 잘라 다시 묻는다(SDK 의 iterateAllDataSourceRows).',
  },
  { name: '토큰', value: `사람마다 워크스페이스마다 ${API_TOKEN_MAX_LIVE}개`, note: '살아 있는(폐기 · 만료되지 않은) 것만 센다.' },
  {
    name: '파일 올리기',
    value: `파일 하나 ${MAX_UPLOAD_BYTES / 1024 / 1024}MB`,
    note: `보내기(multipart)의 본문은 500KB 가 아니라 이 상한을 따른다. 만든 업로드는 ${FILE_UPLOAD_TTL_SECONDS / 60}분 안에 보내고 붙인다 — 읽어 받은 파일 주소는 ${FILE_URL_TTL_SECONDS / 60}분 산다.`,
  },
]

/** 오류 코드 — 노션의 코드 그대로. 글(`message`)은 영어(노션의 말투). */
export const ERROR_CODES = {
  invalid_json: { status: 400, when: '본문이 JSON 이 아니다' },
  invalid_request_url: { status: 400, when: '없는 주소 · 받지 않는 메서드' },
  invalid_request: { status: 400, when: '받지 않는 Notion-Version' },
  missing_version: { status: 400, when: 'Notion-Version 머리가 없다' },
  validation_error: { status: 400, when: '본문 · 매개변수가 틀렸다 · 지원하지 않는 기능 · 잠긴 페이지 쓰기' },
  unauthorized: { status: 401, when: '토큰이 없거나 · 틀렸거나 · 폐기 · 만료됐다(어느 쪽인지 말하지 않는다)' },
  restricted_resource: { status: 403, when: '볼 수는 있지만 고칠 권한이 없다 · 내보내기 정책이 막았다 · 토큰의 능력이 모자라다(읽기 전용 토큰의 쓰기)' },
  object_not_found: { status: 404, when: '없거나 볼 권한이 없다(있는지 새지 않는다)' },
  conflict_error: { status: 409, when: '동시에 쓴 것과 부딪쳤다 — 다시 보낸다' },
  rate_limited: { status: 429, when: '요청이 너무 잦다 — Retry-After 만큼 기다린다' },
  internal_server_error: { status: 500, when: '서버 오류 — request_id 를 알려 주세요' },
} as const satisfies Record<ApiErrorCode, { readonly status: number; readonly when: string }>

export const ERROR_SAMPLE = `{
  "object": "error",
  "status": 404,
  "code": "object_not_found",
  "message": "Could not find page with ID: 59833787-2cf9-4fdf-8782-e53db20768a5.",
  "request_id": "c1f8a4f0-7e1d-4f7e-9d65-0b0d6f3c8a12"
}`

/** 예제의 주소 — 설정한 공개 주소(`NEXT_PUBLIC_APP_URL`), 없으면 이 요청의 호스트(프록시 뒤라면 `x-forwarded-*`). */
export function docsOrigin(input: {
  readonly configured?: string | undefined
  readonly host?: string | null
  readonly forwardedHost?: string | null
  readonly forwardedProto?: string | null
}): string {
  const configured = (input.configured ?? '').trim()
  if (configured !== '') {
    try {
      return new URL(configured).origin
    } catch {
      // 읽히지 않는 설정 — 요청의 호스트로
    }
  }
  const host = (input.forwardedHost ?? '').split(',')[0]?.trim() || (input.host ?? '').trim() || 'localhost:3000'
  const proto = (input.forwardedProto ?? '').split(',')[0]?.trim() || (/^(localhost|127\.0\.0\.1)(:|$)/.test(host) ? 'http' : 'https')
  return `${proto}://${host}`
}

export function curlSample(origin: string): string {
  return `curl ${origin}/v1/users/me \\
  -H "Authorization: Bearer ntn_…" \\
  -H "Notion-Version: ${NOTION_VERSION}"`
}

export const ME_SAMPLE = `{
  "object": "user",
  "id": "2c1e7a5d-…",
  "type": "person",
  "name": "김노션",
  "avatar_url": null,
  "person": { "email": "me@example.com" }
}`

export function sdkSample(origin: string): string {
  return `import { Client, collectPaginatedAPI } from '@notionhq/client'

const notion = new Client({
  auth: process.env.NOTION_TOKEN,       // ntn_…
  baseUrl: '${origin}',
  notionVersion: '${NOTION_VERSION}',
})

const me = await notion.users.me({})

// 쪽을 넘기며 모두 — 커서는 SDK 가 이어 준다
const rows = await collectPaginatedAPI(notion.dataSources.query, {
  data_source_id: '…',
  filter: { property: '점수', number: { greater_than_or_equal_to: 4 } },
  sorts: [{ property: '점수', direction: 'descending' }],
})`
}

export const SDK_ERROR_SAMPLE = `import { APIErrorCode, APIResponseError } from '@notionhq/client'

try {
  await notion.pages.retrieve({ page_id })
} catch (error) {
  if (APIResponseError.isAPIResponseError(error) && error.code === APIErrorCode.ObjectNotFound) {
    // 없거나 볼 수 없다
  } else {
    throw error
  }
}`

/** 댓글에 파일 붙이기(AP-1) — 파일 올리기(만들기 → 보내기) 다음에 댓글을 만든다. */
export const COMMENT_ATTACHMENT_SAMPLE = `const upload = await notion.fileUploads.create({ mode: 'single_part', filename: '회의록.pdf' })
await notion.fileUploads.send({
  file_upload_id: upload.id,
  file: { filename: '회의록.pdf', data: new Blob([bytes], { type: 'application/pdf' }) },
})

await notion.comments.create({
  parent: { page_id: '…' },                 // 답글은 parent 대신 discussion_id
  rich_text: [{ text: { content: '회의록입니다' } }], // 파일이 있으면 [] 도 된다
  attachments: [{ type: 'file_upload', file_upload_id: upload.id }], // 셋까지
})`

export const PAGINATION_SAMPLE = `{
  "object": "list",
  "results": [ … ],
  "next_cursor": "b186YjoxNTAz…",
  "has_more": true,
  "type": "page_or_data_source",
  "page_or_data_source": {}
}`

/** 노션과 다른 점 — 정본 [보강 API-1] ⑥ ~ ⑩ 를 쉬운 말로 줄였다. 자세한 것은 정본. */
export const DIFFERENCES: readonly { readonly title: string; readonly items: readonly string[] }[] = [
  {
    title: '토큰과 범위',
    items: [
      '개인 토큰만 있다 — 통합(봇) · OAuth 는 없다. 공식 SDK 에 있지만 받지 않는 주소(뷰 · 페이지 마크다운 쓰기 · AI 에이전트 등)는 400 validation_error 로 까닭을 말한다(주소 절의 "받지 않는 주소").',
      `웹훅은 설정 → 내 계정 → API 토큰의 그 토큰 줄에서 만든다(API 로는 만들지 않는다) · 토큰을 폐기하거나 만료되면 구독은 멈추고 ${API_WEBHOOK_STOPPED_DAYS}일 뒤 지워진다.`,
      '토큰은 만든 사람 그대로다 — 노션은 개인 토큰의 사용자 목록을 막지만 여기서는 연다(앱의 멤버 화면과 같다).',
      `받는 판은 ${NOTION_VERSION} 하나다.`,
    ],
  },
  {
    title: '페이지 (⑥)',
    items: [
      '내장 커버(그라디언트 · 단색)는 null 로 읽힌다(노션의 모양이 없다).',
      '올린 파일의 아이콘 · 커버 · 파일 속성은 노션처럼 { type: "file", file: { url, expiry_time } } — 읽은 값을 그대로 다시 보내면 같은 값이다.',
      '없는 선택 옵션 이름은 거부한다(노션은 새로 만든다) — 옵션은 데이터 소스 고치기로 만든다.',
      '잠긴 페이지에 쓰면 400 · 내보내기 정책이 꺼진 워크스페이스는 소유자만 읽고 쓴다.',
      'filter_properties 는 읽기(GET /v1/pages/{id} · 질의)에서만 듣는다 — 만들기 · 고치기의 응답은 모든 속성.',
    ],
  },
  {
    title: '페이지 옮기기 · 템플릿 · 이모지 (⑭)',
    items: [
      '옮기기의 부모는 page_id 만 — data_source_id(페이지를 행으로 바꾸기) · 워크스페이스 최상위 · 데이터베이스 행 옮기기는 400. 데이터베이스는 이 주소가 아니라 PATCH /v1/databases/{id} 의 parent 로 옮긴다.',
      '새 부모의 맨 뒤에 붙는다 · 잠긴 페이지도 옮긴다(앱처럼 — 잠금은 내용만 막는다) · 휴지통의 페이지 · 부모는 400.',
      '다른 teamspace · 개인 페이지로 가는 것처럼 볼 수 있는 사람이 바뀌는 옮기기는 그 페이지의 전체 권한이 있어야 한다(아니면 403).',
      '템플릿 목록의 is_default 는 그 데이터베이스의 공유 뷰가 기본으로 둔 템플릿이다(앱의 기본은 뷰마다라 둘 이상일 수 있다).',
    ],
  },
  {
    title: '블록 (⑦)',
    items: [
      '지운 본문 블록은 되살릴 수 없다 — 버전 기록으로 되돌린다(in_trash: false 는 페이지만).',
      '이모지가 아닌 콜아웃 아이콘 · template 쓰기는 400.',
      'link_to_page 는 붙이기로 만든다 — {type: "page_id", page_id} 또는 {type: "database_id", database_id}. 이 토큰이 그 페이지 · 데이터베이스를 볼 수 있어야 한다(아니면 없는 것과 같은 400). PATCH 로 대상을 바꾸기는 400 — 지우고 새로 붙인다. 볼 수 없는 데이터베이스를 가리키는 블록은 page_id 로 읽힌다.',
      'numbered_list_item 의 list_format(numbers · letters · roman) · list_start_index(0~9999)는 목록의 첫 항목에 값이 있을 때만 읽힌다. 첫 항목이 아닌 항목에 써도 저장한다(첫 항목이 되면 적용된다). 1 은 저장하지 않는다.',
      '토글 헤딩은 heading_1~3 의 is_toggleable: true 다 — 그때만 children 을 받는다(아니면 400). 자식이 있는 토글 헤딩을 PATCH 로 is_toggleable: false 로 바꾸기는 400 — 자식을 먼저 옮기거나 지운다(노션 문서에 없는 경우).',
      'synced_block 은 붙이기(PATCH …/children · POST /v1/pages 의 children)로 만든다 — synced_from: null 이면 원본(children 이 없으면 빈 문단 하나) · synced_from: {block_id} 면 사본(children 없음 · 이 토큰이 원본 페이지를 볼 수 있어야 한다 — 아니면 없는 원본과 같은 400). 동기화 블록 안에 동기화 블록 · 사본에 붙이기 · synced_block 고치기는 400.',
      '사본은 has_children: false 이고 자식 목록이 빈 배열이다 — 내용은 synced_from.block_id 의 자식을 읽는다(원본 페이지를 볼 수 있을 때만).',
      '버튼 · 출처 없는 미디어는 unsupported 로 읽힌다.',
    ],
  },
  {
    title: '데이터 소스 · 질의 (⑧)',
    items: [
      'rollup · 장소 · 버튼으로 거르기, 사람 · 연결 · 파일 · rollup 으로 정렬하기는 400.',
      '없는 선택 옵션 이름으로 거르면 거부하지 않고 아무것도 맞지 않는다.',
      '상대 날짜(지난주 등)의 오늘은 UTC 다.',
      '커서는 그 질의에 묶인다 — 필터 · 정렬이 다른 질의에 쓰면 400.',
      '수식의 expression 은 앱의 식(prop("이름")) · 데이터 소스의 created_by · last_edited_by 는 싣지 않는다.',
    ],
  },
  {
    title: '데이터베이스 만들기 · 고치기 (⑨)',
    items: [
      '만들기는 페이지 본문 안의 데이터베이스만 — 워크스페이스 최상위는 400. is_inline: true(기본)는 본문에 표가 펼쳐지고, false 는 본문에 링크 한 줄로 서는 풀페이지 데이터베이스다.',
      'PATCH 의 is_inline 으로 둘을 바꾼다(행 · 뷰 · 권한은 그대로) — 최상위의 true · 연결된 데이터베이스(소유한 데이터 소스가 없는 것)는 400.',
      '한 요청이 한 트랜잭션이다 — 속성 하나라도 거부되면 아무것도 바뀌지 않는다.',
      '선택 옵션은 id 로 잡으면 이름도 바꾼다(노션은 못 한다) · 빠진 옵션은 지운다.',
      'PATCH 의 parent 로 데이터베이스를 옮긴다 — page_id(그 페이지 본문의 끝) 또는 workspace: true(워크스페이스 최상위 — 모든 멤버가 본다). 최상위에서 페이지로 들어가면 링크 한 줄(is_inline: false)이 된다. 최상위로 옮기는 연결된 데이터베이스 · 자기 행 밑 · 다른 종류의 부모는 400.',
      '수식 · relation · rollup 으로의 타입 바꾸기, 버튼 · 장소 속성 만들기는 400.',
    ],
  },
  {
    title: '페이지 Markdown 읽기 (MD-1)',
    items: [
      'GET /v1/pages/{page_id}/markdown — 본문만(첫 줄 제목이 없다) · 문법은 CommonMark + GFM + <details> · <aside> · <u> 다. 노션의 <callout> · <columns> 같은 태그는 쓰지 않는다.',
      '하위 페이지는 펼치지 않고 링크 한 줄 · 올린 이미지 · 파일은 1시간 사는 서명 주소.',
      '블록 약 20,000개까지 — 넘으면 얕은 층부터 자르고 truncated: true · unknown_block_ids(최대 100) · 끝에 <!-- unknown blocks reason="truncated" … -->.',
      '빈 곳은 사유를 적는다 — <!-- unsupported block type="…" id="…" --> (표현 못 함) · <!-- unknown block type="page" reason="forbidden" --> (볼 수 없음 · 제목 · id 없음).',
      '볼 수 없는 페이지의 멘션은 (inaccessible page) 글자 하나로 — 저장된 제목을 쓰지 않는다.',
      '내보내기 정책이 꺼지면 소유자만. markdown_version · include_transcript 는 받지 않는다(400) — 우리 문법은 노션의 v1 · v2 어느 쪽도 아니다.',
    ],
  },
  {
    title: '페이지 Markdown 쓰기 (MD-2)',
    items: [
      'PATCH /v1/pages/{page_id}/markdown — { type: "insert_content" | "update_content" | "replace_content" | "replace_content_range", … }. 응답은 쓴 뒤의 page_markdown(+ 있을 때만 warnings). allow_async 는 받지만 늘 동기로 끝난다.',
      'insert_content { content, after? | position? } — after 는 "앞 글...끝 글" 선택(블록 중간도 된다) · position 은 start · end(기본 end) · 둘 다 주면 400 · 선택이 없거나 여럿이면 400.',
      'update_content { content_updates: [{ old_str, new_str, replace_all_matches? }] (최대 100), allow_deleting_content? } — 정확 · 대소문자 구분 · 여럿에 맞으면 replace_all_matches 가 필요하다.',
      '맞지 않는 항목은 건너뛰고 warnings: [{ code: "no_match" }] — 하나도 안 맞으면 400 이고 아무것도 바꾸지 않는다. 한 요청의 편집은 전부 되거나 전부 안 된다.',
      '글에서 찾고 바뀐 구간에 걸린 블록만 다시 읽는다 — 손대지 않은 블록은 id · 색 · 속성 · 댓글 닻이 그대로다. 한 블록 안의 글만 바뀌면 그 블록의 id 를 지킨다.',
      '보이지 않는 곳(<!-- unsupported … --> · <!-- unknown … --> · (inaccessible page))에 걸리면 400 · 표 · 열 · 동기화 블록 · 목차가 걸려도 400(블록 API 로).',
      '하위 페이지 · 데이터베이스를 지우게 되는 편집은 allow_deleting_content: true 가 있어야 한다(400 이 이름을 적는다) · 볼 수 없는 하위 페이지는 그래도 못 지운다.',
      '새 글이 표현 못 하는 것(변환기의 losses)을 담으면 400 — 조용히 버리지 않는다.',
      'POST /v1/pages 의 markdown — children · content 와 함께 줄 수 없다 · properties.title 이 없으면 첫 # 제목이 제목이 된다 · 블록 5,000개까지.',
    ],
  },
  {
    title: '페이지 Markdown 바꾸기 · 동시 편집 보호 (MD-3)',
    items: [
      'replace_content { new_str, allow_deleting_content? } — 본문 전체를 새 글로. replace_content_range { content, content_range: "앞 글...끝 글", allow_deleting_content? } — 그 구간만. 둘 다 같은 구간 맵 위다: 새 글에서 옛 글과 같은 블록은 옛 블록 그대로(id · 색 · 댓글 닻) · 바뀐 블록만 갈아 끼우고 나머지는 지우거나 새로 만든다.',
      'content_range 는 대소문자를 구분한다 · 맞는 곳이 없거나 여럿이면 400 · 앞 글과 끝 글이 같은 구간으로 모이지 않으면 여럿이다.',
      '보이지 않는 것 — <!-- unsupported … --> · <!-- unknown … --> · <!-- synced block omitted … --> 주석은 새 글에 같은 글 · 같은 차례로 그대로 있어야 한다(없애거나 옮기거나 고치면 400 · allow_deleting_content 로도 못 지운다). 볼 수 없는 페이지의 멘션이 든 페이지는 replace_content 가 400 — update_content 로 둘레만 고친다.',
      '빈 new_str 은 본문 전체 삭제다 — 하위 페이지 · 데이터베이스가 있으면 allow_deleting_content: true 가 있어야 한다. 되돌리기는 페이지 기록(버전)이 한다.',
      '표 · 열 · 동기화 블록 · 목차 · 버튼 · AI 블록은 글로 구조가 돌아오지 않는다 — 표는 글이 같으면 그대로 · 바뀌면 새 표 · 나머지가 바뀌는 구간에 들면 400(블록 API 로).',
      'ETag — GET · PATCH 응답의 머리. 본문의 버전이다(앱 · 블록 API · Markdown API 어느 길로 바뀌어도 값이 바뀐다). 읽은 글이 낡았는지 알려면 이 값을 쓴다.',
      'If-Match — PATCH 에 읽을 때 받은 ETag 를 주면 지금 값과 다를 때 409 conflict_error 이고 아무것도 바뀌지 않는다(응답의 ETag 가 지금 값). 네 모드 모두 그렇다. replace_content 는 If-Match 와 함께 쓰라 — 읽고 고쳐 쓰는 사이에 남이 쓴 것이 통째로 사라진다.',
      'If-Match 가 없으면 노션처럼 그대로 쓴다(SDK 호환 · 필수가 아니다). * 는 늘 맞다 · 약한 값(W/"…")은 맞지 않는다(409) · 따옴표가 없는 꼴은 400.',
    ],
  },
  {
    title: '검색 · 코멘트 · 사용자 (⑩)',
    items: [
      '검색은 제목만 찾는다(본문은 찾지 않는다) · 휴지통은 찾지 않는다 · 기본 정렬은 앱의 "가장 잘 맞는 순".',
      '코멘트의 display_name 은 user 만 · markdown 은 400.',
      '코멘트의 attachments 는 파일 올리기 API 로 올린 파일 셋까지 — { type: "file_upload", file_upload_id } 또는 { type: "file_upload", file_upload: { id } }. 파일이 있으면 rich_text 는 빈 배열이어도 된다 · 고치기는 rich_text 만 바꾸고 붙은 파일은 그대로다.',
      '남의 코멘트를 고치거나 지우면 403(노션은 404) · 해결된 스레드에 답하면 다시 열린다.',
      '사용자 목록은 활동 중인 멤버만(게스트 · 멈춘 사람은 빠진다).',
    ],
  },
  {
    title: '파일 올리기 (⑪)',
    items: [
      'single_part 만 받는다 — multi_part · external_url 은 400(파일 하나가 5MB 라 나눌 일이 없다 · 다른 사이트의 파일을 대신 받아 오지 않는다) · complete 는 늘 400.',
      '이미지 · 비디오 · 오디오(MP3 · M4A · WAV · OGG · FLAC) · PDF(application/pdf — %PDF- 로 시작해야 한다)라고 말하고(content_type) 다른 바이트를 보내면 400 — 그 밖의 형식은 내려받기 파일로 저장된다(앱의 파일 블록과 같다).',
      '붙이기 — 이미지 · 비디오 · 오디오 · pdf · 파일 블록 · 파일 속성 · 페이지와 데이터베이스 아이콘 · 페이지 커버에 { type: "file_upload", file_upload: { id } } · 코멘트의 attachments 에도 붙인다(위의 "검색 · 코멘트 · 사용자").',
      '읽으면 { type: "file", file: { url, expiry_time } } — 이 앱이 서명한 1시간짜리 주소(로그인 없이 열린다 · 캐시하지 말고 다시 읽는다). 업로드 목록은 내 것만.',
    ],
  },
]
