/**
 * RichText[] 직렬화 계약 — F-09-03 / F-01-03
 *
 * 정본: docs/research/09-api-integrations.md F-09-03
 *       docs/research/01-block-editor.md "rich text 값 모델"
 *
 * 로드맵 W2: **"이 주에 고친 계약은 이후 못 고친다."**
 * 마스터 문서 §5.1: "색 enum을 나중에 넣으면 전 블록 마이그레이션."
 *
 * 그래서 MVP 가 bold/italic/strike/code/link 만 쓰더라도 **색 19값과
 * mention/equation 타입 자리는 지금 확정**한다. 값을 안 쓰는 것과
 * 표현할 수 없는 것은 다르다.
 */

import { isUuid } from '../ids.ts'
import { datePlainText, validateDateObject } from './date-value.ts'
import { jsonSafe } from './json-safe.ts'

// ── 색 ────────────────────────────────────────────────────────────────
//
// **정확히 19개다.** `default` + 텍스트 9종 + 배경 9종.
// `default_background` 는 **없다** — 공개 API 열거에도, 헬프센터 목록에도 없다
// (01 문서에서 GAP 1회차 정정 후 2회차에 1차 출처로 재검증됨).
// UI 의 "기본 배경"은 배경이 없는 상태라서 값이 불필요할 뿐이다.
//
// 텍스트색과 배경색을 **동시에 지정할 수 없다**는 제약이 이 표현에서 따라 나온다.
// 필드가 하나이기 때문이다. 두 필드로 쪼개면 노션 API 호환이 깨진다.

export const TEXT_COLORS = [
  'gray', 'brown', 'orange', 'yellow', 'green', 'blue', 'purple', 'pink', 'red',
] as const
export type TextColor = (typeof TEXT_COLORS)[number]

export const COLORS = [
  'default',
  ...TEXT_COLORS,
  ...TEXT_COLORS.map((c) => `${c}_background` as const),
] as const
export type Color = (typeof COLORS)[number]

const COLOR_SET: ReadonlySet<string> = new Set(COLORS)

export function isColor(v: unknown): v is Color {
  return typeof v === 'string' && COLOR_SET.has(v)
}

// ── 한계값 (F-09-03) ──────────────────────────────────────────────────
//
// 순진한 마크다운 임포터가 여기서 400 을 맞는다. 2000자를 넘는 문단은
// 여러 런으로 쪼개 보내야 한다.

export const MAX_RUN_CONTENT = 2000
export const MAX_LINK_URL = 2000
export const MAX_EQUATION = 1000

/**
 * rich text **배열**의 요소 수 상한 (01-block-editor.md "rich text 값 모델").
 *
 * 이 값이 쓰이는 곳은 블록 병합이다(F-01-19): 두 블록의 런을 이어붙였을 때
 * 정규화 후에도 100을 넘으면 **잘라내지 말고 병합을 거부**한다.
 * 잘라내면 사용자가 Backspace 한 번으로 텍스트를 잃는다.
 */
export const MAX_RICH_TEXT_RUNS = 100

/**
 * 글 칸 하나의 글자 상한(CSV 가져오기 · 칸 편집이 같이 쓴다) — 조각 수 × 조각 길이. 조각마다 한 글자를 덜어 둔다(서로게이트 짝을 가르지
 * 않으면 조각이 하나 짧아진다).
 */
export const MAX_CELL_TEXT = MAX_RICH_TEXT_RUNS * 1999

// ── 타입 ──────────────────────────────────────────────────────────────

export type Annotations = {
  bold: boolean
  italic: boolean
  strikethrough: boolean
  underline: boolean
  code: boolean
  color: Color
}

export type MentionType =
  | 'user'
  | 'page'
  | 'group'
  | 'database'
  | 'date'
  | 'link_preview'
  | 'template_mention'
  | 'custom_emoji'

export type RichTextRun = {
  type: 'text' | 'mention' | 'equation'
  annotations: Annotations
  /** 서식 제거 텍스트. **응답 전용 파생값**이며 요청 시 보내도 무시된다. */
  plain_text: string
  /** 응답 전용 파생값. */
  href: string | null
  text?: { content: string; link: { url: string } | null }
  equation?: { expression: string }
  mention?: { type: MentionType; [k: string]: unknown }
}

export const DEFAULT_ANNOTATIONS: Annotations = Object.freeze({
  bold: false,
  italic: false,
  strikethrough: false,
  underline: false,
  code: false,
  color: 'default',
})

/** 평문에서 런 하나를 만든다. */
export function textRun(content: string, annotations: Partial<Annotations> = {}): RichTextRun {
  const ann = { ...DEFAULT_ANNOTATIONS, ...annotations }
  return {
    type: 'text',
    annotations: ann,
    plain_text: content,
    href: null,
    text: { content, link: null },
  }
}

/** RichText[] 에서 검색·인덱싱용 평문을 뽑는다. */
export function toPlainText(runs: readonly RichTextRun[]): string {
  // 관대하게 — 모양이 틀린 런(객체가 아니다 · plain_text 가 문자열이 아니다)은 빈 글자다. 협업 참여자가 검증 없이 쓴 값 하나가
  // 색인 · 복제 · 화면을 던지게 하던 길이다(8a-2 · 정본 §3.4 [보강] 코드 블록 ⑧). 정화는 읽기가 하고 이것은 마지막 방어다.
  return runs.map((r) => (typeof r === 'object' && r !== null && typeof r.plain_text === 'string' ? r.plain_text : '')).join('')
}

/**
 * 글자를 `max` 자(UTF-16 단위) 이하의 조각으로 — 서로게이트 쌍(이모지 등)을 가르지 않는다. 가르면 두 조각에 짝 없는 서로게이트가
 * 남고 PostgreSQL 의 jsonb 가 그 값을 거부한다(저장이 멈춘다). 빈 글자는 조각이 없다.
 */
export function splitText(text: string, max: number = MAX_RUN_CONTENT): string[] {
  const out: string[] = []
  let start = 0
  while (text.length - start > max) {
    let end = start + max
    const last = text.charCodeAt(end - 1)
    if (last >= 0xd800 && last <= 0xdbff && end - 1 > start) end -= 1
    out.push(text.slice(start, end))
    start = end
  }
  if (start < text.length) out.push(text.slice(start))
  return out
}

/**
 * 받은 RichText 를 정화한다 — 배열이 아니면 null. 런마다:
 *
 *   · JSON 으로 나타낼 수 없는 값(bigint …)은 뺀다(`jsonSafe` — 투영의 직렬화가 던진다)
 *   · 계약(`validateRichText`)을 지키면 남기고 `plain_text` 를 다시 계산한다(응답 전용 파생값이다 — 글자 · 수식은 그 글자, 멘션은
 *     받은 문자열이나 빈 글자)
 *   · 어겼으면 **글자를 살린다** — 글자 런의 content 나 받은 plain_text 가 문자열이면 서식 없는 글자 런으로(2000자 단위로 쪼갠다).
 *     살릴 글자가 없으면 뺀다. 정규화의 "가능하면 잃지 않는다"(`collab/normalize.ts`) · 제목 · 코멘트 읽기와 같은 쪽이다
 *
 * 바뀐 것이 없으면 **같은 배열**을, 바뀌지 않은 런은 같은 객체를 둔다 — 본문 정규화가 읽을 때마다 부른다. **던지지 않는다.**
 *
 * 쓰는 곳: 본문의 캡션 정화(`block/props.ts` — 정본 §3.4 [보강] 코드 블록 ⑧) · 캡션 읽기(`block/code.ts`) · 복제(`duplicate-remap.ts`).
 */
export function sanitizeRichText(raw: unknown): RichTextRun[] | null {
  if (!Array.isArray(raw)) return null
  let out: RichTextRun[] | null = null
  for (let i = 0; i < raw.length; i += 1) {
    const item: unknown = raw[i]
    const kept = sanitizeRun(item)
    if (out === null && kept.length === 1 && kept[0] === item) continue
    out ??= raw.slice(0, i) as RichTextRun[]
    out.push(...kept)
  }
  return out ?? (raw as RichTextRun[])
}

function sanitizeRun(item: unknown): RichTextRun[] {
  const safe = jsonSafe(item)
  if (safe !== undefined && validateRichText([safe]).length === 0) {
    const run = safe as RichTextRun
    const plain =
      run.type === 'text'
        ? (run.text?.content ?? '')
        : run.type === 'equation'
          ? (run.equation?.expression ?? '')
          : typeof run.plain_text === 'string'
            ? run.plain_text
            : ''
    return [run.plain_text === plain ? run : { ...run, plain_text: plain }]
  }
  return splitText(salvagedText(safe)).map((chunk) => textRun(chunk))
}

/** 계약을 어긴 런에서 살릴 글자 — 글자 런의 content, 아니면 받은 plain_text. */
function salvagedText(item: unknown): string {
  if (typeof item !== 'object' || item === null) return ''
  const run = item as { type?: unknown; text?: unknown; plain_text?: unknown }
  const content = typeof run.text === 'object' && run.text !== null ? (run.text as { content?: unknown }).content : undefined
  if (run.type === 'text' && typeof content === 'string') return content
  return typeof run.plain_text === 'string' ? run.plain_text : ''
}

// ── 검증 ──────────────────────────────────────────────────────────────

export type ValidationIssue = { path: string; message: string }

/** 안내문에 넣을 값의 모양 — 던지지 않는다(bigint 는 `JSON.stringify` 에서 던진다 · 정화가 이 검증을 부른다). */
function shown(value: unknown): string {
  try {
    return JSON.stringify(value) ?? String(value)
  } catch {
    return typeof value
  }
}

function validateAnnotations(a: unknown, path: string, out: ValidationIssue[]): void {
  if (typeof a !== 'object' || a === null) {
    out.push({ path, message: 'annotations 가 객체가 아닙니다' })
    return
  }
  const ann = a as Record<string, unknown>
  for (const flag of ['bold', 'italic', 'strikethrough', 'underline', 'code']) {
    if (typeof ann[flag] !== 'boolean') {
      out.push({ path: `${path}.${flag}`, message: 'boolean 이어야 합니다' })
    }
  }
  if (!isColor(ann.color)) {
    out.push({
      path: `${path}.color`,
      message: `19개 색 값 중 하나여야 합니다 (default_background 는 존재하지 않습니다): ${shown(ann.color)}`,
    })
  }
}

/**
 * 요청으로 들어온 RichText[] 를 검증한다.
 *
 * 응답 전용 파생값(`plain_text`, `href`)은 **검증하지 않는다** — 보내도 무시하는
 * 것이 계약이므로, 있다고 거부하면 노션 클라이언트가 그대로 돌려보낸 값에
 * 400 을 맞는다.
 */
export function validateRichText(value: unknown, path = 'rich_text'): ValidationIssue[] {
  const issues: ValidationIssue[] = []

  if (!Array.isArray(value)) {
    return [{ path, message: '배열이어야 합니다' }]
  }

  value.forEach((raw, i) => {
    const p = `${path}[${i}]`
    if (typeof raw !== 'object' || raw === null) {
      issues.push({ path: p, message: '객체가 아닙니다' })
      return
    }
    const run = raw as Record<string, unknown>

    if (run.type !== 'text' && run.type !== 'mention' && run.type !== 'equation') {
      issues.push({ path: `${p}.type`, message: "'text' | 'mention' | 'equation' 이어야 합니다" })
    }

    validateAnnotations(run.annotations, `${p}.annotations`, issues)

    if (run.type === 'text') {
      const t = run.text as Record<string, unknown> | undefined
      if (typeof t?.content !== 'string') {
        issues.push({ path: `${p}.text.content`, message: '문자열이어야 합니다' })
      } else if (t.content.length > MAX_RUN_CONTENT) {
        issues.push({
          path: `${p}.text.content`,
          message: `${MAX_RUN_CONTENT}자를 넘습니다 (${t.content.length}). 여러 런으로 쪼개 보내세요.`,
        })
      }
      const link = t?.link as Record<string, unknown> | null | undefined
      if (link != null) {
        if (typeof link.url !== 'string') {
          issues.push({ path: `${p}.text.link.url`, message: '문자열이어야 합니다' })
        } else if (link.url.length > MAX_LINK_URL) {
          issues.push({ path: `${p}.text.link.url`, message: `${MAX_LINK_URL}자를 넘습니다` })
        }
      }
    }

    if (run.type === 'equation') {
      const e = run.equation as Record<string, unknown> | undefined
      if (typeof e?.expression !== 'string') {
        issues.push({ path: `${p}.equation.expression`, message: '문자열이어야 합니다' })
      } else if (e.expression.length > MAX_EQUATION) {
        issues.push({ path: `${p}.equation.expression`, message: `${MAX_EQUATION}자를 넘습니다` })
      }
    }

    if (run.type === 'mention') {
      const m = run.mention as Record<string, unknown> | undefined
      if (typeof m?.type !== 'string') {
        issues.push({ path: `${p}.mention.type`, message: 'mention 타입이 필요합니다' })
      } else if ((m.type === 'user' || m.type === 'page' || m.type === 'group') && mentionTarget(run as RichTextRun) === null) {
        // 사람 · 페이지 멘션은 대상 id 가 전부다 — 표시 텍스트는 저장하지 않는다(정본 §3.9 link_edge 절).
        issues.push({ path: `${p}.mention.${m.type}.id`, message: '대상 id 가 uuid 여야 합니다' })
      } else if (m.type === 'custom_emoji' && customEmojiIdOfRun(run as RichTextRun) === null) {
        // 커스텀 이모지(7c-3a)도 id 가 전부다 — 이름 · 주소는 싣지 않는다(정본 §3.4 [보강] 커스텀 이모지 ⑦).
        issues.push({ path: `${p}.mention.custom_emoji.id`, message: '이모지 id 가 uuid 여야 합니다' })
      } else if (m.type === 'date') {
        // 날짜 멘션(RM-1)은 DB 날짜 속성과 같은 문법 · 같은 함수다(`date-value.ts`). 모르는 필드는 무시한다(다른 멘션과 같다).
        const d = m.date
        if (typeof d !== 'object' || d === null || Array.isArray(d)) {
          issues.push({ path: `${p}.mention.date`, message: '객체여야 합니다' })
        } else {
          issues.push(...validateDateObject(d as Record<string, unknown>, `${p}.mention.date`))
        }
      }
    }
  })

  return issues
}

// ── ProseMirror 어댑터 ────────────────────────────────────────────────
//
// F-09-03 이 명시한 요구사항:
//   "rich text 는 중첩되지 않는 **플랫 런 배열**이다. 클론이 ProseMirror/Slate
//    같은 중첩 mark 모델을 쓰면 **직렬화 시 플래튼, 역직렬화 시 병합**
//    어댑터가 반드시 필요하다."
//
// 우리는 ProseMirror(Tiptap)를 쓰기로 했으므로 이 어댑터가 필수다.

/** 두 annotation 이 같은가. 인접 런 병합 판정에 쓴다. */
export function sameAnnotations(a: Annotations, b: Annotations): boolean {
  return (
    a.bold === b.bold &&
    a.italic === b.italic &&
    a.strikethrough === b.strikethrough &&
    a.underline === b.underline &&
    a.code === b.code &&
    a.color === b.color
  )
}

/**
 * 인접한 동일 서식 런을 합친다.
 *
 * 서버가 병합해 돌려줄 수 있으므로(F-09-03 `[추정]`) **클라이언트는 런 경계
 * 보존을 가정하면 안 된다.** 우리가 저장할 때도 미리 합쳐두면 저장 크기가 줄고
 * 비교가 안정적이 된다.
 *
 * `text` 런만 합친다 — mention/equation 은 각각이 하나의 원자다.
 * 빈 content 런은 제거한다(응답에서 사라질 수 있는 값이다).
 */
export function normalizeRichText(runs: readonly RichTextRun[]): RichTextRun[] {
  const out: RichTextRun[] = []

  for (const run of runs) {
    if (run.type === 'text' && (run.text?.content ?? '') === '') continue

    const prev = out[out.length - 1]
    const mergeable =
      prev !== undefined &&
      prev.type === 'text' &&
      run.type === 'text' &&
      sameAnnotations(prev.annotations, run.annotations) &&
      (prev.text?.link?.url ?? null) === (run.text?.link?.url ?? null)

    if (mergeable && prev.text && run.text) {
      const content = prev.text.content + run.text.content
      out[out.length - 1] = {
        ...prev,
        text: { ...prev.text, content },
        plain_text: content,
      }
    } else {
      out.push({ ...run, plain_text: run.plain_text ?? run.text?.content ?? '' })
    }
  }

  return out
}

// ── 멘션 ──────────────────────────────────────────────────────────────
//
// 노션 공개 API 의 모양 그대로다 — `mention: { type: 'user', user: { id } }` · `{ type: 'page', page: { id } }`.
// **표시 텍스트를 저장하지 않는다**(07 F-07-08 · 05 F-05-09: "page_id 만 저장하고 렌더 시 조인"). 저장하면 이름을
// 바꾸는 순간 전부 낡고, 볼 수 없는 페이지의 제목이 본문에 실린다(§3.2-22 와 같은 누출). `plain_text` 는 비운다 —
// 그래서 검색 색인에도 들어가지 않는다(07 F-07-08: "워크스페이스 검색은 멘션을 찾지 못한다").

export type MentionTarget = { readonly kind: 'user' | 'page' | 'group'; readonly id: string }

/** 사람 · 페이지 · 그룹(GM-1) 멘션이 가리키는 대상. 그 밖의 멘션(날짜 등)이거나 id 가 uuid 가 아니면 null. */
export function mentionTarget(run: RichTextRun): MentionTarget | null {
  if (run.type !== 'mention' || run.mention === undefined) return null
  const m = run.mention as { type?: unknown; user?: { id?: unknown }; page?: { id?: unknown }; group?: { id?: unknown } }
  if (m.type === 'user' && typeof m.user?.id === 'string' && isUuid(m.user.id)) return { kind: 'user', id: m.user.id }
  if (m.type === 'page' && typeof m.page?.id === 'string' && isUuid(m.page.id)) return { kind: 'page', id: m.page.id }
  if (m.type === 'group' && typeof m.group?.id === 'string' && isUuid(m.group.id)) return { kind: 'group', id: m.group.id }
  return null
}

/** 그룹 멘션 런(GM-1) — 사람 멘션과 같은 꼴 · id 만 싣는다(이름은 렌더 때 조인). */
export function groupMentionRun(groupId: string, annotations: Partial<Annotations> = {}): RichTextRun {
  return {
    type: 'mention',
    annotations: { ...DEFAULT_ANNOTATIONS, ...annotations },
    plain_text: '',
    href: null,
    mention: { type: 'group', group: { id: groupId } },
  }
}

export function userMentionRun(userId: string, annotations: Partial<Annotations> = {}): RichTextRun {
  return {
    type: 'mention',
    annotations: { ...DEFAULT_ANNOTATIONS, ...annotations },
    plain_text: '',
    href: null,
    mention: { type: 'user', user: { id: userId } },
  }
}

/** 인라인 수식 조각 — `plain_text` 는 식 그대로(노션 API 와 같다). */
export function equationRun(expression: string, annotations: Partial<Annotations> = {}): RichTextRun {
  return {
    type: 'equation',
    annotations: { ...DEFAULT_ANNOTATIONS, ...annotations },
    plain_text: expression,
    href: null,
    equation: { expression },
  }
}

/**
 * 커스텀 이모지 런(7c-3a)이 가리키는 이모지 — 노션 API 모양 `mention: { type: 'custom_emoji', custom_emoji: { id } }`. 아니면 null.
 * 사람 · 페이지 멘션(`mentionTarget`)과 따로 둔다 — 역인덱스(`link_edge`)에 들어가지 않고 권한으로 거르지 않는다(정본 §3.4 [보강] 커스텀
 * 이모지 ⑦).
 */
export function customEmojiIdOfRun(run: RichTextRun): string | null {
  if (run.type !== 'mention' || run.mention === undefined) return null
  const m = run.mention as { type?: unknown; custom_emoji?: { id?: unknown } }
  return m.type === 'custom_emoji' && typeof m.custom_emoji?.id === 'string' && isUuid(m.custom_emoji.id) ? m.custom_emoji.id : null
}

/** 커스텀 이모지 런 — 이름을 싣지 않는다(`plain_text` 는 비어 있다 · 사람 · 페이지 멘션과 같다). */
export function customEmojiMentionRun(emojiId: string, annotations: Partial<Annotations> = {}): RichTextRun {
  return {
    type: 'mention',
    annotations: { ...DEFAULT_ANNOTATIONS, ...annotations },
    plain_text: '',
    href: null,
    mention: { type: 'custom_emoji', custom_emoji: { id: emojiId } },
  }
}

/**
 * 날짜 멘션 런(RM-1) — 노션 API 모양 `mention: { type: 'date', date: { start, end, time_zone } }`. 사람 · 페이지 멘션과 달리 날짜는 값 자체가
 * 내용이라 `plain_text` 를 저장한다(`start` · 범위면 `start → end`) — 익스포트 · 검색 · AI 읽기가 그대로 글자를 얻는다. 정본 §3.8 [보강 RM-1].
 */
export function dateMentionRun(
  date: { start: string; end?: string | null; time_zone?: string | null },
  annotations: Partial<Annotations> = {},
): RichTextRun {
  const end = date.end ?? null
  return {
    type: 'mention',
    annotations: { ...DEFAULT_ANNOTATIONS, ...annotations },
    plain_text: datePlainText(date.start, end),
    href: null,
    mention: { type: 'date', date: { start: date.start, end, time_zone: date.time_zone ?? null } },
  }
}

export function pageMentionRun(pageId: string, annotations: Partial<Annotations> = {}): RichTextRun {
  return {
    type: 'mention',
    annotations: { ...DEFAULT_ANNOTATIONS, ...annotations },
    plain_text: '',
    href: null,
    mention: { type: 'page', page: { id: pageId } },
  }
}
