'use client'

/**
 * 스킬 — 페이지 메뉴("···")의 "스킬로 만들기" 줄 · 설명 입력 · 머리의 "스킬" 칩 (68번 트랙 SK-2 · F-10-19)
 *
 * 정본: 00-canonical-data-model.md §3.10 [보강 SK-1] 의 SK-2 절
 *
 * 서버 명령은 SK-1 의 `setPageSkill` 하나다(`PUT …/pages/{id}/skill`) — 화면은 두 번째 길을 만들지 않는다. 판정은 서버가 다시 한다:
 * 화면은 줄을 세울지(`canSet` · `canUnset` · `adminsOnly`)만 정한다. "관리자만" 설정에서 멤버는 켜기 · 설명 고치기가 막히고(줄이 꺼진 채 사유를
 * 보인다) **끄기는 된다**. 끄는 것은 확인 없이 된다(되돌리기 쉽다). 켜면 설명 입력이 바로 열린다(비워도 된다) · 고치기도 같은 자리다.
 *
 * 지금 값은 서버가 그릴 때 내려 준다 — 바꾸면 서버 렌더를 다시 받는다(`router.refresh`). 칩은 값을 쥐지 않는다.
 */

import { useEffect, useState, type KeyboardEvent } from 'react'
import { useRouter } from 'next/navigation'

import { MENU_PANEL_PLACE, MENU_ROW, usePageMenu } from './page-menu'

const SKILL_DESCRIPTION_MAX = 300

const isComposing = (e: KeyboardEvent<HTMLInputElement>): boolean => e.nativeEvent.isComposing || e.keyCode === 229

const FAILURE: Readonly<Record<string, string>> = {
  forbidden: '이 워크스페이스에서는 소유자 · 멤버 관리자만 스킬을 만들거나 설명을 고칠 수 있습니다.',
  locked: '잠긴 페이지입니다. 잠금을 풀어야 스킬 표시를 바꿀 수 있습니다.',
  invalid_skill: `설명은 ${SKILL_DESCRIPTION_MAX}자 이하여야 합니다.`,
  not_found: '페이지를 찾을 수 없습니다.',
}

/** 머리의 "스킬" 칩 — 마우스를 올리면(title) · 누르면 설명이 보인다. */
export function SkillBadge({ description }: { description: string | null }) {
  const [open, setOpen] = useState(false)
  const text = description ?? '설명이 없습니다'
  return (
    <span className="flex flex-wrap items-center gap-2">
      <button
        type="button"
        data-testid="page-skill-badge"
        aria-expanded={open}
        title={text}
        onClick={() => setOpen((v) => !v)}
        className="rounded-full border border-neutral-300 px-2 py-0.5 text-xs text-neutral-600 hover:bg-neutral-50 dark:border-neutral-700 dark:text-neutral-300 dark:hover:bg-neutral-800"
      >
        스킬
      </button>
      {open && (
        <span data-testid="page-skill-badge-description" className="min-w-0 break-words text-xs text-neutral-500">
          {text}
        </span>
      )}
    </span>
  )
}

/** 페이지 메뉴 안의 줄 — 스킬로 만들기 · 끄기 · 설명 고치기. */
export function SkillMenuRows({
  workspaceId,
  pageId,
  isSkill,
  description,
  canSet,
  canUnset,
  adminsOnly,
}: {
  workspaceId: string
  pageId: string
  isSkill: boolean
  description: string | null
  canSet: boolean
  canUnset: boolean
  adminsOnly: boolean
}) {
  const router = useRouter()
  const menu = usePageMenu()
  const [editing, setEditing] = useState(false)
  const [draft, setDraft] = useState(description ?? '')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const held = editing || error !== null
  useEffect(
    () =>
      menu?.register('skill', () => {
        setEditing(false)
        setError(null)
      }),
    [menu],
  )
  useEffect(() => {
    menu?.hold('skill', held)
  }, [menu, held])
  useEffect(() => () => menu?.hold('skill', false), [menu])

  async function put(body: { isSkill?: boolean; description?: string | null }): Promise<boolean> {
    setBusy(true)
    setError(null)
    try {
      const res = await fetch(`/api/workspaces/${workspaceId}/pages/${pageId}/skill`, {
        method: 'PUT',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(body),
      })
      if (!res.ok) {
        const code = ((await res.json().catch(() => ({}))) as { error?: string }).error ?? ''
        setError(FAILURE[code] ?? '저장하지 못했습니다.')
        return false
      }
      router.refresh()
      return true
    } catch {
      setError('연결에 실패했습니다.')
      return false
    } finally {
      setBusy(false)
    }
  }

  async function toggle(): Promise<void> {
    if (isSkill) {
      await put({ isSkill: false })
      return
    }
    // 켜면 설명 입력이 바로 열린다 — 비워 둬도 된다
    if (await put({ isSkill: true })) {
      setDraft('')
      setEditing(true)
    }
  }

  async function save(): Promise<void> {
    const next = draft.trim()
    if ((description ?? '') === next.replace(/\s+/g, ' ')) {
      setEditing(false)
      return
    }
    if ([...next].length > SKILL_DESCRIPTION_MAX) {
      setError(FAILURE.invalid_skill ?? '')
      return
    }
    if (await put({ description: next === '' ? null : next })) setEditing(false)
  }

  if (!isSkill && !canSet && !adminsOnly) return null
  if (isSkill && !canUnset) return null
  const blocked = !isSkill && adminsOnly
  return (
    <div className="flex w-full flex-col">
      <button
        type="button"
        data-testid="page-skill-toggle"
        aria-pressed={isSkill}
        disabled={busy || blocked}
        title={blocked ? '이 워크스페이스에서는 소유자 · 멤버 관리자만 스킬로 만들 수 있습니다' : undefined}
        onClick={() => void toggle()}
        className={MENU_ROW}
      >
        {isSkill ? '스킬 끄기' : blocked ? '스킬로 만들기 · 관리자만' : '스킬로 만들기'}
      </button>
      {isSkill && canSet && (
        <button
          type="button"
          data-testid="page-skill-describe"
          disabled={busy}
          onClick={() => {
            setDraft(description ?? '')
            setEditing(true)
          }}
          className={MENU_ROW}
        >
          스킬 설명 고치기
        </button>
      )}
      {editing && (
        <div data-testid="page-skill-editor" className={`${MENU_PANEL_PLACE} flex w-64 flex-col gap-2 popover-surface p-3`}>
          <label className="text-xs text-neutral-600 dark:text-neutral-300" htmlFor="page-skill-description">
            스킬 설명 (비워도 됩니다)
          </label>
          <input
            id="page-skill-description"
            data-testid="page-skill-description"
            autoFocus
            value={draft}
            maxLength={SKILL_DESCRIPTION_MAX}
            placeholder="언제 쓰는 스킬인가요?"
            onChange={(e) => setDraft(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !isComposing(e)) {
                e.preventDefault()
                void save()
              }
            }}
            className="rounded border border-neutral-300 bg-transparent px-2 py-1 text-sm outline-none focus:border-neutral-500 dark:border-neutral-700"
          />
          <div className="flex items-center justify-between text-xs text-neutral-500">
            <span>
              {[...draft].length}/{SKILL_DESCRIPTION_MAX}
            </span>
            <span className="flex gap-1">
              <button
                type="button"
                onClick={() => {
                  setEditing(false)
                  setError(null)
                }}
                className="rounded border border-neutral-300 px-2 py-1 hover:bg-neutral-50 dark:border-neutral-700 dark:hover:bg-neutral-800"
              >
                닫기
              </button>
              <button
                type="button"
                data-testid="page-skill-save"
                disabled={busy}
                onClick={() => void save()}
                className="rounded border border-neutral-300 px-2 py-1 hover:bg-neutral-50 disabled:opacity-50 dark:border-neutral-700 dark:hover:bg-neutral-800"
              >
                저장
              </button>
            </span>
          </div>
          {error !== null && (
            <p role="alert" data-testid="page-skill-error" className="text-xs text-red-600">
              {error}
            </p>
          )}
        </div>
      )}
      {!editing && error !== null && (
        <p role="alert" data-testid="page-skill-error" className={`${MENU_PANEL_PLACE} w-64 popover-surface p-3 text-xs text-red-600`}>
          {error}
        </p>
      )}
    </div>
  )
}
