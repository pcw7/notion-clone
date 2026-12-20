'use client'

/**
 * "이동" 의 목적지 패널 몸(BD-3 — `move-page-control.tsx` 에서 떼어 냈다). 단추 · 여닫기 · 메뉴와의 약속(`register` · `hold`)은
 * 단추 쪽에 남고, 이 패널(목록 · 미리보기 확인 · 이동 호출)은 연 뒤에야 받는다 — 로드되기 전에 Esc 를 눌러도 닫는 쪽은 단추라 그대로 닫힌다.
 *
 * 경로 · 권한 규칙 · 미리보기 흐름은 `move-page-control.tsx` 머리말 그대로다(목록과 호출만 하고 어디로 옮길 수 있는지는 서버가 정한다).
 */

import { useMemo, useState } from 'react'
import { useRouter } from 'next/navigation'

import { teamspaceIcon } from '../teamspace-icon'
import { PageIconView } from '../page-icon-view'
import { NARROW_POPOVER } from '../topbar-style'
import { MENU_PANEL_PLACE } from './page-menu'
import { moveConfirmTitle, moveFailureMessage, moveNeedsConfirm, movePreviewLines, type MoveKind, type MovePreviewView } from './move-messages'
import type { MoveTargetOption, MoveTeamspaceOption } from './move-page-control'

/** `position` 은 옮기기 라우트만 읽는다 — 형제 사이의 자리(SD-1 · 사이드바 끌기 SD-2 가 쓴다). 이 컨트롤은 맨 끝이라 넣지 않는다. */
type MoveBody = ({ targetParentId: string | null } | { targetTeamspaceId: string } | { targetPrivate: true }) & {
  position?: { before: string } | { after: string }
}

const UNTITLED = '제목 없음'
const OPTION =
  'block w-full rounded px-2 py-1.5 text-left text-sm hover:bg-neutral-100 disabled:opacity-40 dark:hover:bg-neutral-800'

export function MovePicker({
  workspaceId,
  pageId,
  kind,
  inMenu,
  currentParentId,
  currentTeamspaceId,
  currentPrivate,
  targets,
  teamspaces,
  filter,
  onFilter,
  onDone,
}: {
  workspaceId: string
  pageId: string
  kind: MoveKind
  /** 페이지 메뉴("···") 안인가 — 패널이 카드 자리에 선다. */
  inMenu: boolean
  currentParentId: string | null
  currentTeamspaceId: string | null
  currentPrivate: boolean
  targets: MoveTargetOption[]
  teamspaces: MoveTeamspaceOption[]
  /** 검색어는 단추 쪽이 쥔다 — 닫았다 다시 열어도 남는다(떼기 전과 같다). */
  filter: string
  onFilter(value: string): void
  /** 옮겼다 — 패널을 닫고 검색어를 비운다. */
  onDone(): void
}) {
  const router = useRouter()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  /** 확인을 기다리는 이동 — 미리보기가 볼 수 있는 사람이 바뀐다고 했다. */
  const [pending, setPending] = useState<{ body: MoveBody; preview: MovePreviewView } | null>(null)

  // ⚠ 개인 최상위도 부모는 워크스페이스다(판결문 C-9) — 주인까지 봐야 "현재 위치"가 맞는다(7c-7).
  const atWorkspaceRoot = currentParentId === null && currentTeamspaceId === null && !currentPrivate
  const q = filter.trim().toLowerCase()

  const rows = useMemo(() => {
    const withPath = targets.map((t) => ({
      ...t,
      label: t.title || UNTITLED,
      path: t.path.map((title) => title || UNTITLED).join(' / '),
    }))
    if (q === '') return withPath
    return withPath.filter((t) => t.label.toLowerCase().includes(q) || t.path.toLowerCase().includes(q))
  }, [targets, q])

  const teamspaceRows = q === '' ? teamspaces : teamspaces.filter((t) => t.name.toLowerCase().includes(q))

  /** 요청 하나 — 거부되면 문구를 세우고 null. */
  async function post(path: string, body: MoveBody): Promise<Record<string, unknown> | null> {
    const res = await fetch(`/api/workspaces/${workspaceId}/pages/${pageId}/${path}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
    })
    const data = (await res.json().catch(() => ({}))) as Record<string, unknown>
    if (!res.ok) {
      setError(moveFailureMessage(data.error, kind))
      return null
    }
    return data
  }

  async function act(run: () => Promise<void>): Promise<void> {
    setBusy(true)
    setError(null)
    try {
      await run()
    } catch {
      setError('연결에 실패했습니다.')
    } finally {
      setBusy(false)
    }
  }

  const commit = async (body: MoveBody) => {
    if ((await post('move', body)) === null) return
    setPending(null)
    onDone()
    router.refresh()
  }

  /** 자리를 골랐다 — 미리보기를 받고, 볼 수 있는 사람이 바뀌면 묻고, 아니면 곧바로 옮긴다. */
  const choose = (body: MoveBody) =>
    act(async () => {
      const data = await post('move/preview', body)
      if (data === null) return
      const preview = data.preview as MovePreviewView
      if (moveNeedsConfirm(preview)) setPending({ body, preview })
      else await commit(body)
    })

  return (
    <div
      data-testid="move-picker"
      // 좁은 화면에서는 화면 기준으로 선다(TI-2) — 데이터베이스 머리의 "이동" 은 왼쪽에 서서, 단추 기준이면 창의 왼쪽 절반이 화면 밖이다.
      className={`${inMenu ? MENU_PANEL_PLACE : `absolute right-0 z-10 mt-1 ${NARROW_POPOVER}`} w-72 popover-surface p-2`}
    >
      {pending !== null ? (
        <div data-testid="move-preview" className="flex flex-col gap-2 p-1">
          <p className="text-sm font-medium">{moveConfirmTitle(kind)}</p>
          <ul className="flex flex-col gap-1 text-xs text-neutral-600 dark:text-neutral-300">
            {movePreviewLines(pending.preview, kind).map((line) => (
              <li key={line.key} data-testid={`move-preview-${line.key}`}>
                {line.text}
              </li>
            ))}
          </ul>
          <span className="flex items-center gap-1">
            <button
              type="button"
              data-testid="move-preview-confirm"
              disabled={busy}
              onClick={() => void act(() => commit(pending.body))}
              className="rounded border border-neutral-900 px-2 py-0.5 text-xs disabled:opacity-40 dark:border-neutral-100"
            >
              옮기기
            </button>
            <button
              type="button"
              data-testid="move-preview-cancel"
              disabled={busy}
              onClick={() => setPending(null)}
              className="rounded border border-neutral-300 px-2 py-0.5 text-xs disabled:opacity-40 dark:border-neutral-700"
            >
              다른 곳 고르기
            </button>
          </span>
        </div>
      ) : (
        <>
          <input
            autoFocus
            value={filter}
            onChange={(e) => onFilter(e.target.value)}
            placeholder="페이지 · teamspace 검색"
            aria-label="이동할 위치 검색"
            className="mb-1 w-full rounded border border-neutral-300 px-2 py-1 text-sm outline-none focus:border-neutral-900 dark:border-neutral-700 dark:bg-neutral-900 dark:focus:border-neutral-300"
          />

          <ul className="max-h-64 overflow-auto">
            {!atWorkspaceRoot && (
              <li>
                <button
                  type="button"
                  disabled={busy}
                  data-testid="move-to-workspace"
                  onClick={() => void choose({ targetParentId: null })}
                  className={OPTION}
                >
                  워크스페이스 최상위
                  <span className="block text-xs text-neutral-400">워크스페이스 모든 멤버가 봅니다</span>
                </button>
              </li>
            )}

            {(q === '' || '개인 페이지'.includes(q)) && (
              <li>
                <button
                  type="button"
                  disabled={busy || currentPrivate}
                  data-testid="move-to-private"
                  onClick={() => void choose({ targetPrivate: true })}
                  className={OPTION}
                >
                  <span aria-hidden className="mr-1 text-neutral-400">
                    ⚿
                  </span>
                  개인 페이지
                  {currentPrivate ? (
                    <span className="ml-2 text-xs text-neutral-400">현재 위치</span>
                  ) : (
                    <span className="block text-xs text-neutral-400">
                      나만 봅니다 — 이 {kind === 'database' ? '데이터베이스' : '페이지'}에 따로 준 공유가 걷힙니다
                    </span>
                  )}
                </button>
              </li>
            )}

            {teamspaceRows.map((t) => (
              <li key={`teamspace:${t.id}`}>
                <button
                  type="button"
                  disabled={busy || t.id === currentTeamspaceId}
                  data-testid="move-to-teamspace"
                  data-teamspace-id={t.id}
                  onClick={() => void choose({ targetTeamspaceId: t.id })}
                  className={OPTION}
                >
                  <span aria-hidden className="mr-1 text-neutral-400">
                    {teamspaceIcon(t.icon)}
                  </span>
                  {t.name}
                  {t.id === currentTeamspaceId ? (
                    <span className="ml-2 text-xs text-neutral-400">현재 위치</span>
                  ) : (
                    <span className="block text-xs text-neutral-400">{t.name} 멤버가 봅니다</span>
                  )}
                </button>
              </li>
            ))}

            {rows.map((t) => (
              <li key={t.id}>
                <button
                  type="button"
                  disabled={busy || t.id === currentParentId}
                  data-testid="move-to-page"
                  data-page-id={t.id}
                  onClick={() => void choose({ targetParentId: t.id })}
                  className={OPTION}
                >
                  <PageIconView icon={t.icon} fallback className="mr-1.5 align-[-0.125em]" />
                  {t.label}
                  {t.id === currentParentId && (
                    <span className="ml-2 text-xs text-neutral-400">현재 위치</span>
                  )}
                  {t.path !== '' && (
                    <span className="block truncate text-xs text-neutral-400">{t.path}</span>
                  )}
                </button>
              </li>
            ))}

            {rows.length === 0 && teamspaceRows.length === 0 && (
              <li className="px-2 py-3 text-center text-sm text-neutral-400">
                옮길 수 있는 곳이 없습니다
              </li>
            )}
          </ul>
        </>
      )}

      {error && (
        <p role="alert" data-testid="move-error" className="mt-1 px-2 text-sm text-red-600">
          {error}
        </p>
      )}
    </div>
  )
}
