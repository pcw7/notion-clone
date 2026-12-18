/**
 * 트리가 바뀌었을 때 열린 페이지의 머리 경로를 새로 받는다 (ST-5 · F-07-16 · F-01-16)
 *
 * 정본: 00-canonical-data-model.md [보강 ST-4] 끝 "ST-5"
 *
 * 연결 모듈(`tree-live-connect.ts`)이 `nc:tree-changed` 를 알리면 머리의 경로 부품(`page-trail-nav.tsx`)이 이 모듈을 **지연 로드**해 `/trail` 을
 * 묻는다(페이지 경로의 처음 받는 JS 는 예산이 빠듯하다 — 받기 · 견주기는 여기에 둔다). 규칙은 ST-4 와 같다.
 *
 *   · 한 번에 하나 — 묻는 동안 신호가 또 오면 끝난 뒤 **한 번** 더 묻는다(여러 번 와도 한 번)
 *   · `sameTrail` 이면 알리지 않는다 — 바뀐 것이 이 경로에 없으면 그대로 둔다
 *   · 401 · 403 · 404 · 오류 · 모양이 아닌 답이면 아무것도 바꾸지 않는다(밖으로 나간 사람은 사이드바 쪽 `revoked` 가 처리한다)
 */

import { sameTrail, type BreadcrumbTrail } from '../block/breadcrumb.ts'

/** 경로를 묻는 화면 — 페이지(ST-5) · 데이터베이스 · 템플릿 편집(ST-6). */
export type TrailTarget =
  | { readonly kind: 'page'; readonly workspaceId: string; readonly pageId: string }
  | { readonly kind: 'database'; readonly workspaceId: string; readonly databaseId: string }
  | { readonly kind: 'template'; readonly workspaceId: string; readonly databaseId: string; readonly templateId: string }

/** 화면마다 묻는 주소 — 한 곳에서 고른다. */
export function trailUrlOf(target: TrailTarget): string {
  const base = `/api/workspaces/${target.workspaceId}`
  switch (target.kind) {
    case 'page':
      return `${base}/pages/${target.pageId}/trail`
    case 'database':
      return `${base}/databases/${target.databaseId}/trail`
    case 'template':
      return `${base}/databases/${target.databaseId}/trail?template=${target.templateId}`
  }
}

export type TrailRefresher = {
  /** 한 번 묻는다 — 이미 묻는 중이면 끝난 뒤 한 번 더. 끝나면(다시 묻기까지) 이행한다. */
  readonly run: () => Promise<void>
}

async function askTrail(fetchImpl: typeof fetch, url: string): Promise<BreadcrumbTrail | null> {
  try {
    const res = await fetchImpl(url, { cache: 'no-store' })
    if (!res.ok) return null
    const body = (await res.json()) as { readonly trail?: unknown }
    return Array.isArray(body.trail) ? (body.trail as BreadcrumbTrail) : null
  } catch {
    return null
  }
}

export function createTrailRefresher(input: {
  /** 어느 화면의 경로인가 — 페이지 · 데이터베이스 · 템플릿(`trailUrlOf`). */
  readonly target: TrailTarget
  /** 지금 그려 둔 경로. */
  readonly current: () => BreadcrumbTrail
  /** 다른 경로를 받았을 때 — 화면에 알린다. */
  readonly publish: (trail: BreadcrumbTrail) => void
  readonly fetchImpl?: typeof fetch
}): TrailRefresher {
  const { target, current, publish } = input
  const fetchImpl = input.fetchImpl ?? fetch
  const url = trailUrlOf(target)
  let running: Promise<void> | null = null
  let again = false

  async function once(): Promise<void> {
    const next = await askTrail(fetchImpl, url)
    if (next !== null && !sameTrail(current(), next)) publish(next)
  }

  async function loop(): Promise<void> {
    do {
      again = false
      await once()
    } while (again)
  }

  return {
    run() {
      if (running !== null) {
        again = true
        return running
      }
      running = loop().finally(() => {
        running = null
      })
      return running
    },
  }
}
