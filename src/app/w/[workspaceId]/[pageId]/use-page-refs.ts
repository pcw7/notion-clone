/**
 * 본문의 하위 페이지 · 데이터베이스 참조를 만들고 푸는 길 — 제목 맵 다시 읽기 · 만들기 · 도착한 참조 고르기 · 모양 바꾸기 · 표를 데이터베이스로 바꾸기.
 * `body-editor.tsx` 에서 나눴다(HC-17). 맵 · 뷰 · 연결의 ref 는 그쪽이 쥐고 여기는 받아서 읽는다.
 */

import { useCallback, type Dispatch, type RefObject, type SetStateAction } from 'react'
import type { useRouter } from 'next/navigation'
import { NodeSelection } from '@tiptap/pm/state'
import type { EditorView } from '@tiptap/pm/view'

import type { PageIcon } from '@/lib/block/page-icon'
import type { CollabConnection } from '@/lib/collab/collab-connection'
import { containerAt, findContainerById } from '@/lib/editor/pm-blocks'
import { closeSlashMenu, slashMenuState } from '@/lib/editor/slash-menu'
import { mergePageIcons, pageRefIds, type Status } from './body-editor-measure'

/** 하위 페이지를 만들기 전에 `/쿼리` 지우기가 서버에 쌓이기를 기다리는 한도. */
const CONFIRM_TIMEOUT_MS = 10_000
/** 서버가 넣은 참조가 동기화로 도착하기를 기다리는 한도 — 도착하면 그 블록을 고른다. */
const REF_ARRIVAL_TIMEOUT_MS = 5000
/** 화면 위에서 이만큼은 위쪽 막대가 가린다 — 고른 줄이 그 안이면 가운데로 굴린다. */
const TOPBAR_CLEARANCE = 80

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))

export function usePageRefs({
  workspaceId,
  pageId,
  router,
  setStatus,
  redrawNodeViews,
  viewRef,
  connectionRef,
  pageRefTitlesRef,
  databaseInlineRef,
  pageIconsRef,
  refreshingTitlesRef,
}: {
  workspaceId: string
  pageId: string
  router: ReturnType<typeof useRouter>
  setStatus: Dispatch<SetStateAction<Status>>
  redrawNodeViews(): void
  viewRef: RefObject<EditorView | null>
  connectionRef: RefObject<CollabConnection | null>
  pageRefTitlesRef: RefObject<Map<string, string | null>>
  databaseInlineRef: RefObject<Map<string, boolean>>
  pageIconsRef: RefObject<Map<string, PageIcon>>
  /** 제목을 다시 읽는 중인가 — 한 번에 하나만. */
  refreshingTitlesRef: RefObject<boolean>
}) {
  // ── 제목 맵 ─────────────────────────────────────────────────────────

  /** 모르는 참조를 받았으면 맵을 다시 읽는다 — 노드 뷰는 맵이 바뀌어도 스스로 다시 그리지 않는다. */
  const refreshPageRefTitles = useCallback(async () => {
    if (refreshingTitlesRef.current) return
    refreshingTitlesRef.current = true
    try {
      const res = await fetch(`/api/workspaces/${workspaceId}/pages/${pageId}/page-ref-titles`)
      if (!res.ok) return
      const data = (await res.json()) as {
        pageRefTitles?: Record<string, string | null>
        pageIcons?: Record<string, PageIcon>
        databaseInline?: Record<string, boolean>
      }
      pageRefTitlesRef.current = new Map(Object.entries(data.pageRefTitles ?? {}))
      // 모양(TI-1)도 같이 — 서버가 말한 것만이 아는 것이다(말하지 않은 데이터베이스는 모른다 = 이름 줄만)
      databaseInlineRef.current = new Map(Object.entries(data.databaseInline ?? {}))
      mergePageIcons(pageIconsRef.current, Object.keys(data.pageRefTitles ?? {}), data.pageIcons)
      redrawNodeViews()
    } catch {
      // 다음 참조가 도착하면 다시 청한다.
    } finally {
      refreshingTitlesRef.current = false
    }
  }, [workspaceId, pageId, redrawNodeViews, refreshingTitlesRef, pageRefTitlesRef, databaseInlineRef, pageIconsRef])

  const checkUnknownRefs = useCallback(
    (view: EditorView) => {
      const unknown = pageRefIds(view).some((id) => !pageRefTitlesRef.current.has(id))
      if (unknown) void refreshPageRefTitles()
    },
    [refreshPageRefTitles, pageRefTitlesRef],
  )

  // ── 참조 만들기 ─────────────────────────────────────────────────────

  /**
   * 하위 페이지 만들기 (F-02-13 · CRDT 6b · 6d).
   *
   * 참조 노드를 **로컬에 넣지 않는다** — 서버도 부모 본문에 넣으므로 둘이 되고, 그러면 문서 순서의 첫째만 남아 사용자가 고른
   * 자리가 아닐 수 있다(§3.2-24). 대신 캐럿이 있던 블록 id 를 넘겨 서버가 그 자리에 넣는다(`createPage` 의 `at`).
   *
   * `/쿼리` 를 지운 편집이 **서버에 쌓인 뒤에** 넘긴다 — 먼저 넘기면 서버가 보는 그 블록에는 아직 `/페이지` 글자가 있어
   * 대체가 아니라 뒤에 들어간다.
   *
   * 인라인 데이터베이스(26번 트랙 I-2)도 같은 흐름이다 — 참조 노드(`database_ref`)를 서버가 그 자리에 넣는다(`createInlineDatabase`).
   */
  /** 서버가 넣은 참조 노드가 동기화로 도착하면 그 블록을 고르고 거기로 간다 — 상한 안에 안 오면 그만둔다(하위 페이지 만들기 · 페이지로 바꾸기). */
  const selectArrivedRef = useCallback(async (id: string): Promise<void> => {
    const deadline = Date.now() + REF_ARRIVAL_TIMEOUT_MS
    for (;;) {
      const current = viewRef.current
      if (!current) return
      const placed = findContainerById(current.state.doc, id)
      if (placed) {
        current.dispatch(current.state.tr.setSelection(NodeSelection.create(current.state.doc, placed.contentPos)).scrollIntoView())
        current.focus()
        // 위에서 굴러 들어오면 위쪽 막대 밑에 걸린다 — 그때는 가운데로
        const element = current.nodeDOM(placed.contentPos)
        if (element instanceof HTMLElement && element.getBoundingClientRect().top < TOPBAR_CLEARANCE) element.scrollIntoView({ block: 'center' })
        return
      }
      if (Date.now() > deadline) return
      await sleep(50)
    }
  }, [viewRef])

  const createRef = useCallback(async (
    kind: 'page' | 'database',
    // 연결된 데이터베이스(L-2) — 고르개를 열 때 잡은 자리(`at`)와 붙일 원본. 없으면 지금 캐럿 · 새 데이터베이스
    // 전체 페이지 데이터베이스(TI-1) — `page: true` 면 처음부터 링크 한 줄로 만들고 만든 뒤 그 데이터베이스 화면으로 간다(하위 페이지를 만들 때와 같이 그 안으로 든다)
    options: { readonly at?: string | null; readonly linkedDataSourceId?: string; readonly template?: 'wiki'; readonly page?: boolean } = {},
  ) => {
    const label = kind === 'page' ? '하위 페이지' : options.template === 'wiki' ? '위키' : options.linkedDataSourceId === undefined ? '데이터베이스' : '연결된 데이터베이스'
    const view = viewRef.current
    const connection = connectionRef.current
    if (!view || !connection) return
    const at = options.at !== undefined ? options.at : (containerAt(view.state.selection.$from)?.id ?? null)

    // 메뉴가 열려 있으면 `/쿼리` 를 지운다. 서버 왕복 사이에 더 입력했어도 플러그인 상태가 매핑을 따라온다.
    const tr = view.state.tr
    const state = slashMenuState(view.state)
    if (state.active && view.state.selection.head > state.from) tr.delete(state.from, view.state.selection.head)
    closeSlashMenu(tr)
    view.dispatch(tr)

    try {
      await Promise.race([
        connection.confirm(),
        sleep(CONFIRM_TIMEOUT_MS).then(() => {
          throw new Error('timeout')
        }),
      ])
    } catch {
      setStatus({ kind: 'error', message: `연결이 끊겨 ${label}를 만들지 못했습니다. 연결이 돌아오면 다시 시도해 주세요.` })
      return
    }

    let id: string
    try {
      const res =
        kind === 'page'
          ? await fetch(`/api/workspaces/${workspaceId}/pages`, {
              method: 'POST',
              headers: { 'content-type': 'application/json' },
              body: JSON.stringify({ parentPageId: pageId, at }),
            })
          : await fetch(`/api/workspaces/${workspaceId}/pages/${pageId}/databases`, {
              method: 'POST',
              headers: { 'content-type': 'application/json' },
              body: JSON.stringify({
                ...(at === null ? {} : { at }),
                ...(options.linkedDataSourceId === undefined ? {} : { linkedDataSourceId: options.linkedDataSourceId }),
                ...(options.template === undefined ? {} : { template: options.template }),
                ...(options.page === true ? { inline: false } : {}),
              }),
            })
      const data = await res.json()
      if (!res.ok) {
        setStatus({ kind: 'error', message: `${label}를 만들지 못했습니다.` })
        return
      }
      id = kind === 'page' ? String(data.page.id) : String(data.database.id)
      // 만든 사람은 그 페이지 · 데이터베이스를 볼 수 있다. 참조가 도착하기 전에 맵에 넣어 둔다.
      pageRefTitlesRef.current.set(id, kind === 'page' ? String(data.page.title ?? '') : String(data.database.name ?? ''))
      // 로컬에서 방금 만든 데이터베이스 참조의 모양도 — 참조가 도착하기 전에 알아야 모르는 것으로 그려지지 않는다(TI-1)
      if (kind === 'database') databaseInlineRef.current.set(id, data.database.isInline !== false)
    } catch {
      setStatus({ kind: 'error', message: '연결에 실패했습니다.' })
      return
    }

    // 전체 페이지 데이터베이스(TI-1) — 만들었으면 그 화면으로 간다. 참조 노드는 서버가 본문에 넣었다(뒤로 오면 링크 한 줄이 서 있다)
    if (options.page === true) {
      router.push(`/w/${workspaceId}/db/${id}`)
      return
    }

    // 사이드바 · 하위 페이지 목록은 서버 렌더다.
    router.refresh()

    await selectArrivedRef(id)
  }, [workspaceId, pageId, router, selectArrivedRef, setStatus, viewRef, connectionRef, pageRefTitlesRef, databaseInlineRef])

  /**
   * 본문 안의 데이터베이스를 펼친 표 ↔ 링크 한 줄로 바꾼다(TI-1 · F-04-14) — 서버 설정(`database.is_inline`)이다. 문서(Y.Doc)는 건드리지 않는다 — 같은 `database_ref` 이고
   * 모양은 이름 맵이 정한다. 성공하면 맵만 고치고 노드 뷰를 다시 그린다(고른 블록 · 포커스는 문서 상태라 그대로다 · 스크롤을 옮기지 않는다). 실패하면 까닭을 말한다 —
   * 링크 한 줄은 호스트에 붙지 않아 권한을 미리 모르므로 서버의 거부가 까닭을 알리는 길이다.
   */
  const changeDatabaseShape = useCallback(
    async (databaseId: string, inline: boolean) => {
      try {
        const res = await fetch(`/api/workspaces/${workspaceId}/databases/${databaseId}`, {
          method: 'PATCH',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ inline }),
        })
        if (!res.ok) {
          const reason = ((await res.json().catch(() => null)) as { error?: string } | null)?.error
          const message =
            res.status === 403
              ? '이 데이터베이스의 모양을 바꿀 권한이 없습니다.'
              : res.status === 409
                ? '잠긴 데이터베이스는 모양을 바꿀 수 없습니다. 잠금을 풀고 다시 시도해 주세요.'
                : reason === 'linked_only'
                  ? '연결된 데이터베이스는 페이지로 바꿀 수 없습니다.'
                  : res.status === 404
                    ? '데이터베이스를 찾지 못했습니다.'
                    : '모양을 바꾸지 못했습니다.'
          setStatus({ kind: 'error', message })
          return
        }
        databaseInlineRef.current.set(databaseId, inline)
        redrawNodeViews()
      } catch {
        setStatus({ kind: 'error', message: '연결에 실패했습니다.' })
      }
    },
    [workspaceId, redrawNodeViews, setStatus, databaseInlineRef],
  )

  /**
   * 표를 데이터베이스로 바꾸기(TD-1 · F-01-18) — 서버 명령이다. 표를 고친 편집이 서버에 쌓인 뒤에 부른다(서버가 읽는 표가 낡지 않게).
   * 바뀐 본문(표 자리에 데이터베이스)은 동기화로 온다 — 로컬에는 아무것도 하지 않는다. 되돌리기로는 돌아가지 않는다(버전 기록에 남는다).
   */
  const convertTableToDatabase = useCallback(async (tableBlockId: string) => {
    const connection = connectionRef.current
    if (!connection) return
    try {
      await Promise.race([
        connection.confirm(),
        sleep(CONFIRM_TIMEOUT_MS).then(() => {
          throw new Error('timeout')
        }),
      ])
    } catch {
      setStatus({ kind: 'error', message: '연결이 끊겨 표를 바꾸지 못했습니다. 연결이 돌아오면 다시 시도해 주세요.' })
      return
    }
    const { requestTableToDatabase } = await import('@/lib/editor/table-to-database-client')
    const outcome = await requestTableToDatabase(workspaceId, pageId, tableBlockId)
    if (!outcome.ok) {
      setStatus({ kind: 'error', message: outcome.message })
      return
    }
    // 사이드바 · 하위 페이지 목록은 서버 렌더다.
    router.refresh()
  }, [workspaceId, pageId, router, setStatus, connectionRef])

  // 옮기기 전에 밀린 편집이 서버에 쌓여야 한다(MV-1 · 표 바꾸기와 같다) — 못 쌓으면 던진다
  const confirmEdits = useCallback(async (): Promise<void> => {
    const connection = connectionRef.current
    if (!connection) throw new Error('offline')
    await Promise.race([
      connection.confirm(),
      sleep(CONFIRM_TIMEOUT_MS).then(() => {
        throw new Error('timeout')
      }),
    ])
  }, [connectionRef])

  return { checkUnknownRefs, selectArrivedRef, createRef, changeDatabaseShape, convertTableToDatabase, confirmEdits }
}
