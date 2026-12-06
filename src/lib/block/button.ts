/**
 * 버튼 블록 — 라벨 (자동화 5e-1 · F-08-06 · 순수)
 *
 * 정본: 00-canonical-data-model.md §3.10 [보강] 자동화 엔진 · 버튼 속성 ⑰
 *
 * 버튼 블록의 내용은 라벨 하나다(`properties.label`) — 본문(Y.Doc)에 살아서 협업 · 버전 · 되돌리기를 다른 블록처럼 탄다. 액션은 본문이
 * 아니라 automation 에 있다(`automation/button-block.ts`). 정화는 수식의 식과 같은 자리(`props.ts`)다.
 */

export const BUTTON_TYPE = 'button' as const
/** 라벨의 길이 상한(08 — 버튼 속성의 이름과 같은 감각 · 단추에 들어가는 글이다). */
export const MAX_BUTTON_LABEL = 100
/** 라벨이 비었을 때 그리는 글(`/버튼` 이 만드는 라벨도 이것이다). */
export const DEFAULT_BUTTON_LABEL = '버튼'

/** 저장된 라벨 — 없거나 문자열이 아니면 빈 문자열. */
export function buttonLabelOf(props: Readonly<Record<string, unknown>> | null | undefined): string {
  const value = props?.label
  return typeof value === 'string' ? value : ''
}

/** 그릴 라벨 — 비었으면 "버튼". */
export function buttonDisplayLabel(props: Readonly<Record<string, unknown>> | null | undefined): string {
  const label = buttonLabelOf(props).trim()
  return label === '' ? DEFAULT_BUTTON_LABEL : label
}

/** 상한까지 자른다 — 대리쌍의 앞 반쪽에서 끊지 않는다. */
export function clampButtonLabel(text: string): string {
  if (text.length <= MAX_BUTTON_LABEL) return text
  const cut = text.slice(0, MAX_BUTTON_LABEL)
  const last = cut.charCodeAt(cut.length - 1)
  return last >= 0xd800 && last <= 0xdbff ? cut.slice(0, -1) : cut
}

/** 라벨을 쓴 새 props — 비면 키를 지운다(그릴 때 "버튼") · 상한까지 자른다 · 줄바꿈은 빈칸으로. 다른 키는 그대로다. */
export function withButtonLabel(props: Readonly<Record<string, unknown>>, label: string): Record<string, unknown> {
  const next = { ...props }
  const text = clampButtonLabel(label.replace(/[\r\n]+/g, ' ').trim())
  if (text === '') delete next.label
  else next.label = text
  return next
}

/**
 * "어디서 왔나" 표시(BB-1 · 정본 [보강 BB-1]) — 편집기가 버튼 블록을 복제 · 붙여넣어 새 id 를 줄 때 **버튼 노드에만** 옛 블록 id 를 남긴다.
 * 서버가 그 블록의 automation 이 없을 때 이 표시를 보고 옛 블록의 액션을 복사한다(한 번 — `ux_automation_button_block`). 다른 타입의
 * props 에는 남지 않는다(정화가 지운다).
 */
export const COPIED_FROM_KEY = 'copied_from' as const

const UUID_SHAPE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

/** 표시된 옛 블록 id(소문자) — 없거나 모양이 틀리면 null. */
export function copiedFromOf(props: Readonly<Record<string, unknown>> | null | undefined): string | null {
  const value = props?.[COPIED_FROM_KEY]
  return typeof value === 'string' && UUID_SHAPE.test(value) ? value.toLowerCase() : null
}

/** 표시를 단 새 props — 옛 id 가 uuid 가 아니면 표시 없이 그대로. */
export function withCopiedFrom(props: Readonly<Record<string, unknown>>, oldBlockId: string): Record<string, unknown> {
  if (!UUID_SHAPE.test(oldBlockId)) return { ...props }
  return { ...props, [COPIED_FROM_KEY]: oldBlockId.toLowerCase() }
}

/** 표시를 뺀 props — 표시가 없으면 같은 객체. */
export function withoutCopiedFrom<T extends Readonly<Record<string, unknown>>>(props: T): T {
  if (!Object.hasOwn(props, COPIED_FROM_KEY)) return props
  const next: Record<string, unknown> = { ...props }
  delete next[COPIED_FROM_KEY]
  return next as T
}

/** 평문으로 — 내보내기 · 복사(정본 ⑰ — `[버튼: ‹라벨›]`). */
export function buttonPlainText(props: Readonly<Record<string, unknown>>): string {
  return `[버튼: ${buttonDisplayLabel(props)}]`
}
