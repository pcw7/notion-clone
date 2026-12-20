/**
 * 인라인 데이터베이스의 미리보기 — 본문 안의 표 (26번 트랙 I-3 · F-04-14 · 순수)
 *
 * 정본: 00-canonical-data-model.md §3.5 [보강 I-1] ⑥
 *
 * 편집기의 데이터베이스 참조 노드 뷰가 그리는 작은 표의 모양을 정한다. 데이터는 그 데이터베이스의 **첫 뷰**(탭 순서 · 본문의 탭에서 골랐으면 그 뷰)의 행 읽기
 * (`GET /views/{id}/rows`)가 주는 것 그대로다 — 그 뷰의 필터 · 정렬 · 보이는 열 · 수동 순서를 따른다. 여기서는 그것을 머리와 칸의 글자로만
 * 바꾼다(DOM 을 모른다).
 *
 *   - **처음 몇 행만** — 04 F-04-14 *"인라인: 세로 공간이 제한적이라 load limit 설정(10/25/50/100)이 함께 제공된다"*. 더 있으면 "더 보기" 로
 *     데이터베이스 화면을 연다. 본문 안에서 페이지를 넘기지 않는다(v1).
 *   - **칸 값이 있는 열만 · 몇 개만** — 제목 · 글 · 숫자 · 선택 · 상태 · 체크 · 날짜. 사람(이름을 따로 읽어야 한다) · relation · rollup ·
 *     수식 · 고유 ID · 단추는 뺀다 — 미리보기에 틀린 글자(\"떠난 사용자\" 등)를 그리느니 그리지 않는다. 칸을 고치는 것은 데이터베이스 화면에서다.
 */

/** 본문 안에 그리는 행 수 — 04 의 load limit 의 가장 작은 값. */
export const INLINE_PREVIEW_ROWS = 10
/**
 * 본문 안의 갤러리(IB-5a)가 처음 읽는 카드 수 — 끝의 "+ 새로 만들기" 칸까지 열둘이다. 본문 폭(720px)의 격자는 카드가 작게 · 보통 · 크게일 때 4 · 3 · 2칸이라
 * 열둘이면 어느 것이나 마지막 줄이 꽉 찬다(10이면 세 크기 모두 줄이 빈다).
 */
export const INLINE_GALLERY_CARDS = 11
/**
 * 본문 안의 타임라인이 설 수 있는 높이(px · IB-5b) — 행이 천 줄까지라 그대로 두면 본문이 그만큼 길어진다. 머리(32)와 열한 줄 반: 반 줄이 잘려 보여 더 있다는
 * 것이 드러난다. 넘치는 줄은 자기 틀 안에서 굴린다.
 */
export const INLINE_TIMELINE_PX = 400
/**
 * 본문 안의 차트가 설 수 있는 높이(px · IB-5b) — 본문 폭(720px)의 세로 막대 · 선 · 도넛은 360 안팎이라 그대로 들고, 그룹 수만큼 길어지는 가로 막대만 자기 틀
 * 안에서 굴린다. 지도의 보통 높이와 같다(지도는 뷰의 높이 설정을 그대로 따른다 — 도구줄에서 고른 높이가 듣지 않으면 고장으로 보인다).
 */
export const INLINE_CHART_PX = 480
/** 그룹이 걸린 뷰(IB-2b)가 본문 안에서 처음 읽는 행의 합의 어림 — 그룹이 많아도 페이지 하나가 표 화면 몇 개의 무게가 되지 않게. */
const INLINE_GROUPED_ROWS = 100
/**
 * 그룹(보드의 열 · 하위 그룹이면 칸)마다 처음 읽는 행 수 — 평평한 표와 같은 수(10)이고, 그룹이 많으면(행이 있는 것이 열을 넘으면) 그만큼 준다.
 * **그룹은 빼지 않는다**: 행이 있는 그룹은 적어도 한 행이 서고 머리의 개수는 전부의 것이며 나머지는 덩이의 "더 보기" 로 읽는다.
 */
export const inlineGroupRows = (groups: number): number =>
  Math.max(1, Math.min(INLINE_PREVIEW_ROWS, Math.floor(INLINE_GROUPED_ROWS / groups)))
/** 그리는 열 수의 상한 — 본문 폭에 맞춘다(제목 포함). */
export const INLINE_PREVIEW_COLUMNS = 5

export type InlinePreview = {
  /** 머리 — 열 이름. */
  readonly headers: readonly string[]
  /** 행마다 id(누르면 그 행 페이지)와 칸의 글자(머리와 같은 차례). */
  readonly rows: readonly { readonly id: string; readonly cells: readonly string[] }[]
  /** 누르면 그 행 페이지를 여는 칸의 차례 — 제목 열(없으면 첫 열). */
  readonly openAt: number
  /** 그린 것보다 더 있다(첫 뷰의 다음 페이지가 있다). */
  readonly more: boolean
  /**
   * 데이터베이스의 구조 잠금(LO-1 · 7f-2) — 잠겼는가 · 풀 수 있는 사람인가 · 한 줄("OOO 님이 잠금 · …" — 풀 수 있는 사람에게만 서버가 준다).
   * 읽지 못했으면 없다(단추를 세우지 않는다).
   */
  readonly lock?: { readonly locked: boolean; readonly canToggle: boolean; readonly note: string | null }
}

// `inlinePreviewOf`(행 읽기 → 칸 글자)는 `inline-preview-rows.ts` — 칸 서식 · 속성 종류를 끌어와 처음 읽을 때 지연 로드한다(BD-4).

/** 같은 데이터베이스를 다시 읽지 않는 시간 — 맵이 바뀌어 노드 뷰가 모두 다시 만들어질 때(`setProps({ nodeViews })`) 왕복이 늘지 않게. */
export const INLINE_PREVIEW_FRESH_MS = 15_000

/** 노드 뷰가 쓰는 미리보기 출처 — 이미 읽은 것(`peek`)과 읽기(`load`). `viewId` 는 탭에서 고른 뷰(IB-2a) — 없으면 첫 뷰다. 뷰마다 따로 기억한다. */
export type InlinePreviewSource = {
  /** 마지막으로 읽은 것 — 다시 만들어진 노드 뷰가 곧바로 그린다(표가 비었다 다시 차지 않게). 읽은 적 없으면 undefined. */
  readonly peek: (databaseId: string, viewId?: string | null) => InlinePreview | null | undefined
  /** 읽는다 — 방금(`freshMs` 안에) 읽었거나 읽는 중이면 그것을 돌려준다. 실패(null)는 기억하지 않는다(다음에 다시 읽는다). */
  readonly load: (databaseId: string, viewId?: string | null) => Promise<InlinePreview | null>
  /** 그 데이터베이스의 기억을 모두 버린다 — 잠금을 바꾼 뒤 곧바로 다시 읽게(LO-1). */
  readonly invalidate: (databaseId: string) => void
}

/** 읽기 함수에 짧은 캐시를 씌운다. 페이지(편집기)마다 하나 — 페이지를 다시 열면 새로 읽는다. */
export function inlinePreviewSource(
  fetchPreview: (databaseId: string, viewId: string | null) => Promise<InlinePreview | null>,
  now: () => number = Date.now,
  freshMs: number = INLINE_PREVIEW_FRESH_MS,
): InlinePreviewSource {
  const entries = new Map<string, { at: number; value: InlinePreview | null | undefined; promise: Promise<InlinePreview | null> }>()
  const keyOf = (databaseId: string, viewId: string | null): string => `${databaseId} ${viewId ?? ''}`
  return {
    peek: (databaseId, viewId = null) => entries.get(keyOf(databaseId, viewId))?.value,
    invalidate: (databaseId) => {
      for (const [key, hit] of entries) if (key.startsWith(keyOf(databaseId, null))) hit.at = Number.NEGATIVE_INFINITY
    },
    load: (databaseId, viewId = null) => {
      const key = keyOf(databaseId, viewId)
      const hit = entries.get(key)
      if (hit !== undefined && now() - hit.at < freshMs) return hit.promise
      // 다시 읽는 동안에도 peek 는 앞의 것을 준다
      const entry: { at: number; value: InlinePreview | null | undefined; promise: Promise<InlinePreview | null> } = {
        at: now(),
        value: hit?.value,
        promise: Promise.resolve(null),
      }
      entry.promise = fetchPreview(databaseId, viewId)
        .catch(() => null)
        .then((value) => {
          entry.value = value
          if (value === null) entry.at = Number.NEGATIVE_INFINITY
          return value
        })
      entries.set(key, entry)
      return entry.promise
    },
  }
}
