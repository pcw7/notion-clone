'use client'

/**
 * 출처 고르기 — AI 채팅 입력 위의 범위를 여러 개로 (QA-4 · F-10-06 · 정본 §3.10 [QA-4])
 *
 * 노션의 `All sources` 처럼 하나 또는 여럿 — 여기의 출처는 워크스페이스 안의 **페이지(하위 포함)** 와 **팀스페이스**뿐이다(웹 · 커넥터는 없다).
 * "워크스페이스 전체" 는 나머지를 비운다 · 팀스페이스는 켜고 끄는 줄(요금제가 허락하지 않으면 까닭과 함께 꺼진다) · 페이지는 제목으로 찾아 넣고
 * 빼기(✓) · 고른 것은 칩(×)으로. 10개까지(겹침 없음 · 고른 차례). 판정은 턴마다 서버가 다시 한다(여기서 보이는 것은 고를 때의 제목이다).
 */

import { CHAT_SCOPE_FULL_NOTE, CHAT_TEAMSPACE_PLAN_NOTE } from '@/lib/ai/chat-client'
import { CHAT_SCOPE_SOURCES_MAX, type ChatScopePick } from '@/lib/ai/chat-shared'
import { PagePicker, type PickedPage } from './page-picker'

const CHIP = 'inline-flex max-w-[14rem] items-center gap-1 rounded border px-1.5 py-0.5 text-xs'

/** 고른 것의 이름 — 비면 "제목 없음". */
const pickName = (p: Pick<ChatScopePick, 'title'>) => p.title.trim() || '제목 없음'

export function ScopePicker({
  workspaceId,
  picks,
  onChange,
  onClose,
  teamspaces,
  teamspaceAllowed,
}: {
  workspaceId: string
  picks: readonly ChatScopePick[]
  onChange: (next: ChatScopePick[]) => void
  onClose: () => void
  teamspaces: readonly { readonly id: string; readonly name: string }[]
  teamspaceAllowed: boolean
}) {
  const full = picks.length >= CHAT_SCOPE_SOURCES_MAX
  const has = (kind: ChatScopePick['kind'], id: string) => picks.some((p) => p.kind === kind && p.id === id)
  const toggle = (pick: ChatScopePick) => {
    if (has(pick.kind, pick.id)) onChange(picks.filter((p) => !(p.kind === pick.kind && p.id === pick.id)))
    else if (!full) onChange([...picks, pick])
  }
  const selectedPages = new Set(picks.filter((p) => p.kind === 'page').map((p) => p.id))

  return (
    <div data-testid="ai-chat-scope-popover" role="dialog" aria-label="출처 고르기" className="popover-surface flex w-full max-w-md flex-col gap-2 p-2 text-xs">
      <div className="flex items-center justify-between gap-2">
        <span className="font-medium text-neutral-700 dark:text-neutral-200">출처 고르기</span>
        <span data-testid="ai-chat-scope-tally" className="text-neutral-500 dark:text-neutral-400">
          {picks.length} / {CHAT_SCOPE_SOURCES_MAX}
        </span>
      </div>
      <button
        type="button"
        data-testid="ai-chat-scope-workspace"
        aria-pressed={picks.length === 0}
        className="rounded px-2 py-1 text-left text-sm hover:bg-neutral-100 aria-pressed:bg-neutral-200 dark:hover:bg-neutral-800 dark:aria-pressed:bg-neutral-700"
        onClick={() => onChange([])}
      >
        워크스페이스 전체
      </button>
      {picks.length > 0 && (
        <ul data-testid="ai-chat-scope-chips" aria-label="고른 출처" className="flex flex-wrap gap-1">
          {picks.map((p) => (
            <li
              key={`${p.kind}:${p.id}`}
              data-testid="ai-chat-scope-chip"
              data-kind={p.kind}
              data-id={p.id}
              className={`${CHIP} border-neutral-300 bg-neutral-50 text-neutral-700 dark:border-neutral-600 dark:bg-neutral-800 dark:text-neutral-200`}
            >
              <span className="truncate">
                {p.kind === 'teamspace' ? '팀 · ' : ''}
                {pickName(p)}
              </span>
              <button
                type="button"
                data-testid="ai-chat-scope-chip-remove"
                aria-label={`${pickName(p)} 빼기`}
                className="shrink-0 text-neutral-400 hover:text-neutral-700 dark:hover:text-neutral-100"
                onClick={() => toggle(p)}
              >
                ×
              </button>
            </li>
          ))}
        </ul>
      )}
      {full && (
        <p data-testid="ai-chat-scope-full" className="text-amber-700 dark:text-amber-400">
          {CHAT_SCOPE_FULL_NOTE}
        </p>
      )}
      {teamspaces.length > 0 && (
        <fieldset className="flex flex-col gap-0.5">
          <legend className="mb-0.5 text-neutral-500 dark:text-neutral-400">팀스페이스</legend>
          {teamspaces.map((t) => {
            const checked = has('teamspace', t.id)
            return (
              <label
                key={t.id}
                title={teamspaceAllowed ? '이 팀스페이스의 페이지에서 찾습니다' : CHAT_TEAMSPACE_PLAN_NOTE}
                className="flex min-w-0 items-center gap-2 rounded px-2 py-0.5 hover:bg-neutral-100 has-[:disabled]:opacity-50 dark:hover:bg-neutral-800"
              >
                <input
                  type="checkbox"
                  data-testid="ai-chat-scope-teamspace-option"
                  data-teamspace-id={t.id}
                  checked={checked}
                  disabled={!teamspaceAllowed || (!checked && full)}
                  onChange={() => toggle({ kind: 'teamspace', id: t.id, title: t.name })}
                />
                <span className="truncate text-sm">{t.name}</span>
              </label>
            )
          })}
          {!teamspaceAllowed && <p className="px-2 text-neutral-500 dark:text-neutral-400">{CHAT_TEAMSPACE_PLAN_NOTE}</p>}
        </fieldset>
      )}
      <div className="flex flex-col gap-0.5">
        <span className="text-neutral-500 dark:text-neutral-400">페이지(하위 포함)</span>
        <PagePicker
          workspaceId={workspaceId}
          testId="ai-chat-page-picker"
          selected={selectedPages}
          canAdd={!full}
          cancelLabel="완료"
          onPick={(page: PickedPage) => toggle({ kind: 'page', id: page.id, title: page.title })}
          onCancel={onClose}
        />
      </div>
    </div>
  )
}
