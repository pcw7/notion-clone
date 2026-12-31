/**
 * 북마크 카드의 메타를 주소로 읽고 기억한다 — 편집기 노드 뷰(F-4b · 정본 §3.4 [보강 F-4] ⑤)
 *
 * 블록에는 주소만 있다([보강 F-3] ①). 노드 뷰는 그릴 때마다 묻지 않고 한 번 읽은 답을 주소(해시를 뗀 것)로 기억한다 — 서버의 전역 캐시가
 * 7일을 살리므로 화면이 한 번 읽은 것을 그 편집기가 사는 동안 쓰는 것으로 충분하다. 못 읽은 것(429 · 연결)은 기억하지 않는다. 같은 주소의
 * 동시 요청은 하나를 나눈다(`file-meta.ts` 와 같은 꼴).
 *
 * 순수 모듈이다 — 읽는 함수를 밖에서 받는다(화면은 `GET /link-preview?url=` · 다시 가져오기는 `POST /link-preview` · 검사는 가짜).
 */

import { bookmarkCacheUrl } from '../block/bookmark-block.ts'

export type BookmarkMeta = {
  readonly status: 'ok' | 'failed' | 'skipped'
  readonly title: string | null
  readonly description: string | null
  readonly imageUrl: string | null
  readonly siteName: string | null
}

/** 다시 가져오기([보강 F-4] ⑥)의 끝 — 화면은 이것을 말로 옮긴다(`BOOKMARK_REFRESH_MESSAGES`). */
export type BookmarkRefreshOutcome = 'refreshed' | 'recent' | 'failed' | 'unfetchable' | 'rate_limited'

export type BookmarkRefresh = { readonly outcome: BookmarkRefreshOutcome; readonly meta: BookmarkMeta | null }

export const BOOKMARK_REFRESH_MESSAGES: Readonly<Record<BookmarkRefreshOutcome, string>> = {
  refreshed: '미리보기를 다시 가져왔습니다.',
  recent: '방금 다시 가져오기를 했습니다. 1분 뒤에 다시 할 수 있습니다.',
  failed: '지금은 가져오지 못했습니다.',
  unfetchable: '이 주소는 미리보기를 가져올 수 없습니다.',
  rate_limited: '잠시 뒤에 다시 시도해 주세요.',
}

export type BookmarkMetaSource = {
  readonly get: (url: string) => Promise<BookmarkMeta | null>
  readonly peek: (url: string) => BookmarkMeta | null
  /** 다시 가져온다 — 답의 메타로 기억을 바꾸고 듣는 카드에 알린다. 같은 주소의 동시 요청은 하나. */
  readonly refresh: (url: string) => Promise<BookmarkRefreshOutcome>
  readonly refreshing: (url: string) => boolean
  /** 그 주소(해시를 뗀 것)의 다시 가져오기가 시작하고 끝날 때 부른다. 돌려주는 것은 그만 듣기. */
  readonly subscribe: (url: string, listener: () => void) => () => void
}

export function bookmarkMetaSource(
  load: (url: string) => Promise<BookmarkMeta | null>,
  reload: (url: string) => Promise<BookmarkRefresh> = async () => ({ outcome: 'failed', meta: null }),
): BookmarkMetaSource {
  const known = new Map<string, BookmarkMeta>()
  const pending = new Map<string, Promise<BookmarkMeta | null>>()
  const reloading = new Map<string, Promise<BookmarkRefreshOutcome>>()
  const listeners = new Map<string, Set<() => void>>()
  const tell = (key: string): void => {
    for (const listener of [...(listeners.get(key) ?? [])]) listener()
  }
  return {
    refreshing: (url) => reloading.has(bookmarkCacheUrl(url) ?? ''),
    subscribe: (url, listener) => {
      const key = bookmarkCacheUrl(url)
      if (key === null) return () => {}
      const set = listeners.get(key) ?? new Set()
      listeners.set(key, set.add(listener))
      return () => {
        set.delete(listener)
      }
    },
    refresh: (url) => {
      const key = bookmarkCacheUrl(url)
      if (key === null) return Promise.resolve('unfetchable')
      const inflight = reloading.get(key)
      if (inflight !== undefined) return inflight
      // 처음 읽기가 아직 오는 중이면 그것이 끝난 뒤에 — 늦게 온 옛 답이 새 것을 덮지 않게
      const request = Promise.resolve(pending.get(key))
        .then(() => reload(key))
        .catch((): BookmarkRefresh => ({ outcome: 'failed', meta: null }))
        .then(({ outcome, meta }) => {
          if (meta !== null) known.set(key, meta)
          reloading.delete(key)
          tell(key)
          return outcome
        })
      reloading.set(key, request)
      tell(key)
      return request
    },
    peek: (url) => {
      const key = bookmarkCacheUrl(url)
      return key === null ? null : (known.get(key) ?? null)
    },
    get: (url) => {
      const key = bookmarkCacheUrl(url)
      if (key === null) return Promise.resolve(null)
      const have = known.get(key)
      if (have !== undefined) return Promise.resolve(have)
      const inflight = pending.get(key)
      if (inflight !== undefined) return inflight
      const request = load(key)
        .then((meta) => {
          if (meta !== null) known.set(key, meta)
          return meta
        })
        .catch(() => null)
        .finally(() => {
          pending.delete(key)
        })
      pending.set(key, request)
      return request
    },
  }
}

/** 화면이 쓰는 것 — 그 워크스페이스의 `/link-preview` 로 읽고 다시 가져온다. `request` 는 검사가 바꿔 끼운다. */
export function bookmarkMetaSourceOf(workspaceId: string, request: typeof fetch = (input, init) => fetch(input, init)): BookmarkMetaSource {
  const route = `/api/workspaces/${workspaceId}/link-preview`
  const pathOf = (url: string): string => `${route}?url=${encodeURIComponent(url)}`
  return bookmarkMetaSource(
    async (url) => {
      const res = await request(pathOf(url))
      return res.ok ? bookmarkMetaOfResponse(await res.json()) : null
    },
    async (url) => {
      const res = await request(route, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ url }) })
      const result = bookmarkRefreshOfResponse(res.status, await res.json().catch(() => null))
      // 읽기(GET)의 답은 브라우저가 5분 들고 있다 — 새로 받아 두지 않으면 새로 고친 화면이 옛 메타를 읽는다
      if (result.meta !== null) await request(pathOf(url), { cache: 'reload' }).catch(() => undefined)
      return result
    },
  )
}

const textOrNull = (value: unknown): string | null => (typeof value === 'string' && value.trim() !== '' ? value : null)

/** `GET /link-preview` 의 답을 메타로 — 모양이 틀리면 null. 그림 주소는 http(s) 만 다시 확인한다(화면의 `<img src>` 에 들어간다). */
export function bookmarkMetaOfResponse(payload: unknown): BookmarkMeta | null {
  const preview = (payload as { preview?: unknown } | null | undefined)?.preview
  if (typeof preview !== 'object' || preview === null) return null
  const p = preview as Record<string, unknown>
  if (p.status !== 'ok' && p.status !== 'failed' && p.status !== 'skipped') return null
  const image = textOrNull(p.imageUrl)
  return {
    status: p.status,
    title: textOrNull(p.title),
    description: textOrNull(p.description),
    imageUrl: image !== null && /^https?:\/\//i.test(image) ? image : null,
    siteName: textOrNull(p.siteName),
  }
}

/** `POST /link-preview` 의 답을 — 상태 코드와 본문. 모양이 틀리면 "가져오지 못했다". */
export function bookmarkRefreshOfResponse(status: number, payload: unknown): BookmarkRefresh {
  if (status === 429) return { outcome: 'rate_limited', meta: null }
  const body = payload as { refreshed?: unknown; reason?: unknown } | null | undefined
  const meta = status === 200 ? bookmarkMetaOfResponse(payload) : null
  if (status === 200 && body?.refreshed === true) return { outcome: 'refreshed', meta }
  const reason = body?.reason
  return { outcome: reason === 'recent' || reason === 'unfetchable' ? reason : 'failed', meta }
}
