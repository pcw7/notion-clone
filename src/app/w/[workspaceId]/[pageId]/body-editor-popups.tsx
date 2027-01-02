/** 본문 편집기의 두 목록 팝업 — `:` 커스텀 이모지 · `/` 블록 삽입. `body-editor.tsx` 에서 나눴다(HC-17). 상태와 키 조작은 그쪽에 있고 여기는 그리기만 한다. */

import type { Dispatch, SetStateAction } from 'react'

import { customEmojiImagePath } from '@/lib/block/page-icon'
import { MENU_IDS } from '@/lib/editor/combobox-a11y'
import type { SlashCommand } from '@/lib/editor/slash-menu'
import type { MenuUi, useMentionMenus } from './use-mention-menus'

type Mention = ReturnType<typeof useMentionMenus>

export function EmojiMenuPopup({
  workspaceId,
  emojiUi,
  emojiCandidates,
  pickEmoji,
  setEmojiUi,
}: {
  workspaceId: string
  emojiUi: Mention['emojiUi']
  emojiCandidates: NonNullable<Mention['emojiList']>
  pickEmoji: Mention['pickEmoji']
  setEmojiUi: Mention['setEmojiUi']
}) {
  return (
    <ul
      id={MENU_IDS.emoji.listbox}
      role="listbox"
      aria-label="커스텀 이모지"
      data-testid="emoji-menu"
      style={{ left: emojiUi.left, top: emojiUi.top }}
      className="absolute z-10 max-h-72 w-64 overflow-auto popover-surface py-1"
    >
      {emojiCandidates.map((entry, i) => (
        <li key={entry.id}>
          <button
            type="button"
            id={MENU_IDS.emoji.option(i)}
            role="option"
            data-testid="emoji-menu-option"
            data-emoji-id={entry.id}
            aria-selected={i === Math.min(emojiUi.index, emojiCandidates.length - 1)}
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => pickEmoji(entry)}
            onMouseEnter={() => setEmojiUi((m) => ({ ...m, index: i }))}
            className={`flex w-full items-center gap-2 px-3 py-1.5 text-left text-sm ${
              i === Math.min(emojiUi.index, emojiCandidates.length - 1) ? 'bg-neutral-100 dark:bg-neutral-800' : ''
            }`}
          >
            {/* eslint-disable-next-line @next/next/no-img-element -- 세션으로 인증되는 우리 경로(아이콘 · 본문의 이모지와 같다) */}
            <img src={customEmojiImagePath(workspaceId, entry.id)} alt="" className="h-5 w-5 flex-none object-contain" />
            <span className="truncate font-mono">:{entry.name}:</span>
          </button>
        </li>
      ))}
    </ul>
  )
}

export function SlashMenuPopup({
  menu,
  items,
  execute,
  setMenu,
}: {
  menu: MenuUi
  items: readonly SlashCommand[]
  execute(command: SlashCommand): void
  setMenu: Dispatch<SetStateAction<MenuUi>>
}) {
  return (
    <ul
      id={MENU_IDS.slash.listbox}
      role="listbox"
      aria-label="블록 삽입"
      style={{ left: menu.left, top: menu.top }}
      className="absolute z-10 max-h-72 w-64 overflow-auto popover-surface py-1"
    >
      {items.map((command, i) => (
        <li key={command.id}>
          <button
            type="button"
            id={MENU_IDS.slash.option(i)}
            role="option"
            aria-selected={i === menu.index}
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => execute(command)}
            onMouseEnter={() => setMenu((m) => ({ ...m, index: i }))}
            className={`block w-full px-3 py-1.5 text-left text-sm ${
              i === menu.index ? 'bg-neutral-100 dark:bg-neutral-800' : ''
            }`}
          >
            {command.label}
            <span className="ml-2 text-xs text-neutral-400">{command.group}</span>
          </button>
        </li>
      ))}
    </ul>
  )
}
