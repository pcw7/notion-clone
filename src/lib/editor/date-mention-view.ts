/**
 * 날짜 멘션 칩의 노드 뷰 + 고르개(RM-1) — `@내일` · `@12월 25일`
 *
 * ⚠ 이 파일은 브라우저에서만 로드된다(`document` 를 쓴다).
 *
 *   span.blk-mention.blk-mention-date[data-mention-type=date][data-date=<start>][title=<전체 날짜>]  "@내일"
 *
 * 라벨은 서버에 묻지 않고 그 자리에서 만든다(`date-mention.ts` `dateChip`). 망가진 attr 은 던지지 않고 `plainText` 나 "날짜" 로 그린다(AT-1).
 *
 * 누르면(편집할 수 있을 때만) 작은 팝오버에 `<input type="date">` — 바꾸면 **그 노드의 attr 만** 바꾼다(`setNodeMarkup` · `plainText` 도 함께 ·
 * 한 트랜잭션). 읽기 전용(편집 권한 없음 · 버전 미리보기 · 제안 모드)이면 열리지 않는다 — 노드 뷰는 편집 가능 여부가 바뀌어도 다시 만들어지지
 * 않으므로 누르는 순간에 묻는다(체크박스와 같다). Esc · 바깥 누르기로 닫는다. 팝오버는 편집기 밖(`document.body`)에 뜬다 — 링크 · 수식 팝오버와
 * 같은 겹침 규칙(편집기의 변환 · 잘림을 받지 않는다).
 */

import type { Node as PmNode } from '@tiptap/pm/model'
import type { EditorView, NodeView } from '@tiptap/pm/view'

import { isDateOnlyStart, leadLabel, leadsFor } from '../database/reminder-leads.ts'
import {
  browserTimeZone,
  chipReminderOf,
  chipReminderPast,
  dateChip,
  dateMentionAttr,
  dateMentionPlainText,
  localDateString,
  readChipReminder,
  readDateMention,
  withNewStart,
  type ChipReminder,
} from './date-mention.ts'

/** 고르개의 리드 이름 — 날짜만이면 "당일 오전 9시 · 1일 전 · 2일 전 · 1주 전", 시각이 있으면 "정시 · 5분 전 …". */
const DATE_ONLY_LEAD_NAMES: Readonly<Record<number, string>> = { 0: '당일 오전 9시', 1440: '1일 전', 2880: '2일 전', 10080: '1주 전' }
export function reminderLeadName(lead: number, start: string): string {
  return isDateOnlyStart(start) ? (DATE_ONLY_LEAD_NAMES[lead] ?? leadLabel(lead, true)) : leadLabel(lead, false)
}

export type DateMentionViewDeps = {
  /** 날짜를 고칠 수 있는가 — 없으면 `view.editable` 만 본다. 편집기는 제안 모드도 막는다(직접 고치기는 제안이 아니다). */
  dateEditable?: () => boolean
}

/** 한 번에 하나만 — 다른 칩을 누르면 앞의 것을 닫는다. */
let closeOpenPopover: (() => void) | null = null

export function dateMentionNodeView(
  initial: PmNode,
  view: EditorView,
  getPos: () => number | undefined,
  deps: DateMentionViewDeps = {},
): NodeView {
  const dom = document.createElement('span')
  dom.className = 'blk-mention blk-mention-date'
  dom.contentEditable = 'false'
  dom.dataset.mentionType = 'date'

  const chip = dateChip(initial.attrs.mention, initial.attrs.plainText, localDateString())
  dom.textContent = chip.text
  if (chip.title !== null) dom.title = chip.title
  if (chip.start !== null) dom.dataset.date = chip.start
  // 종(RM-2) — 날짜 멘션의 리마인더만. 종 글자는 CSS(`::after`)가 그린다. 지남은 클라이언트가 계산한다(표를 읽지 않는다).
  const initialDate = readDateMention(initial.attrs.mention)
  const initialReminder = chipReminderOf(initial.attrs)
  if (initialDate !== null && initialReminder !== null) {
    dom.dataset.reminder = 'true'
    dom.dataset.reminderLead = String(initialReminder.lead_minutes)
    if (chipReminderPast(initialDate, initialReminder)) dom.dataset.reminderPast = 'true'
    dom.title = `${dom.title === '' ? '' : `${dom.title} · `}리마인더 ${reminderLeadName(initialReminder.lead_minutes, initialDate.start)}`
  }

  let closePopover: (() => void) | null = null
  /** 열려 있는 고르개의 저장 — 칩을 다시 누르면 바깥 누르기와 같다(저장하고 닫는다). */
  let commitRef: ((restoreFocus: boolean) => void) | null = null

  const canEdit = (): boolean => view.editable && (deps.dateEditable?.() ?? true)

  const open = (): void => {
    const pos = getPos()
    if (pos === undefined) return
    const node = view.state.doc.nodeAt(pos)
    const date = node === null ? null : readDateMention(node.attrs.mention)
    if (date === null) return

    closeOpenPopover?.()

    const pop = document.createElement('div')
    pop.className = 'popover-surface blk-date-popover'
    pop.dataset.testid = 'date-mention-popover'
    pop.setAttribute('role', 'dialog')
    pop.setAttribute('aria-label', '날짜 고르기')
    const input = document.createElement('input')
    input.type = 'date'
    input.className = 'blk-date-input'
    input.dataset.testid = 'date-mention-input'
    input.value = date.start.slice(0, 10)
    // 리마인더 고르기(RM-2) — 없음 + 그 날짜 값의 모양에 맞는 리드 목록(서버가 받는 목록과 같다 · `leadsFor`)
    const currentReminder = node === null ? null : chipReminderOf(node.attrs)
    const select = document.createElement('select')
    select.className = 'blk-date-input blk-date-reminder'
    select.dataset.testid = 'date-mention-reminder'
    select.setAttribute('aria-label', '리마인더')
    const none = document.createElement('option')
    none.value = ''
    none.textContent = '리마인더 없음'
    select.append(none)
    for (const lead of leadsFor(date.start)) {
      const option = document.createElement('option')
      option.value = String(lead)
      option.textContent = reminderLeadName(lead, date.start)
      select.append(option)
    }
    select.value = currentReminder === null ? '' : String(currentReminder.lead_minutes)
    pop.append(input, select)

    const rect = dom.getBoundingClientRect()
    pop.style.left = `${Math.max(8, Math.min(rect.left, window.innerWidth - 220))}px`
    pop.style.top = `${rect.bottom + 4}px`

    const close = (restoreFocus: boolean): void => {
      if (closePopover === null) return
      closePopover = null
      if (closeOpenPopover === closeFn) closeOpenPopover = null
      document.removeEventListener('mousedown', onOutside, true)
      document.removeEventListener('keydown', onKey, true)
      pop.remove()
      if (restoreFocus && view.dom.isConnected) view.focus()
    }
    // 버린다 — 들고 있는 값은 쓰지 않는다(Esc · 다른 칩 · 노드 뷰가 사라질 때)
    const closeFn = (): void => close(false)

    /**
     * `change` 는 값을 들고만 있는다(pending). Chrome 의 날짜 입력은 키보드로 칸을 칠 때 칸마다 `change` 를 낸다(월 칸에 "1" → 1월 ·
     * 연도 칸에 "2" → 0002년) — 그때마다 쓰면 치다 만 값이 저장된다. 저장은 Enter · 바깥 누르기 · 포커스가 밖으로 나갈 때 한 번만.
     */
    let pending = ''
    input.addEventListener('change', () => {
      pending = input.value
    })
    // 리마인더도 값을 들고만 있는다 — 날짜와 **한 트랜잭션**으로 쓴다(null = 건드리지 않았다 · '' = 없음)
    let pendingLead: string | null = null
    select.addEventListener('change', () => {
      pendingLead = select.value
    })

    const commit = (restoreFocus: boolean): void => {
      if (closePopover === null) return
      const value = pending
      const lead = pendingLead
      pending = ''
      pendingLead = null
      const year = Number(value.slice(0, 4))
      const at = getPos()
      const current = at === undefined ? null : view.state.doc.nodeAt(at)
      const now = current === null ? null : readDateMention(current.attrs.mention)
      const writable = at !== undefined && current !== null && now !== null && canEdit()
      // 날짜 — 값이 없거나 지금과 같거나 · 치다 만 연도(1000 미만)이면 바꾸지 않는다
      const moved = !writable || value === '' || year < 1000 || value === now.start.slice(0, 10) ? null : withNewStart(now, value)
      // 리마인더 — 같은 리드면 건 사람 · 타임존을 그대로 둔다(고르개를 열었다 닫는다고 건 사람이 바뀌지 않는다)
      const before = writable ? chipReminderOf(current.attrs) : null
      let reminder: ChipReminder | null = before
      if (writable && lead !== null) {
        const wanted = lead === '' ? null : Number(lead)
        reminder =
          wanted === null ? null : before !== null && before.lead_minutes === wanted ? before : readChipReminder({ lead_minutes: wanted, time_zone: browserTimeZone() }, (moved ?? now).start)
      }
      const reminderChanged = before?.lead_minutes !== reminder?.lead_minutes || before?.time_zone !== reminder?.time_zone
      // 먼저 닫는다 — 쓰는 순간 이 노드 뷰가 다시 그려지며 사라진다
      close(restoreFocus)
      if (!writable || (moved === null && !reminderChanged)) return
      const attrs: Record<string, unknown> = { ...current.attrs, reminder }
      if (moved !== null) {
        attrs.mention = moved.end === null && moved.timeZone === null ? dateMentionAttr(moved.start) : { type: 'date', date: { start: moved.start, end: moved.end, time_zone: moved.timeZone } }
        attrs.plainText = dateMentionPlainText(moved)
      }
      view.dispatch(view.state.tr.setNodeMarkup(at, undefined, attrs))
    }
    commitRef = commit

    const onOutside = (event: MouseEvent): void => {
      const target = event.target
      if (target instanceof Node && (pop.contains(target) || dom.contains(target))) return
      commit(false)
    }
    const onKey = (event: KeyboardEvent): void => {
      if (event.key === 'Escape') {
        event.preventDefault()
        event.stopPropagation()
        pending = ''
        close(true)
      } else if (event.key === 'Enter' && (event.target === input || event.target === select)) {
        event.preventDefault()
        event.stopPropagation()
        // Enter 가 칸을 확정하는 `change` 보다 먼저 올 수 있다 — 지금 입력의 값을 들고 있는 값으로 삼는다
        pending = input.value
        pendingLead = select.value
        commit(true)
      }
    }
    pop.addEventListener('focusout', (event) => {
      const next = event.relatedTarget
      if (next instanceof Node && !pop.contains(next)) commit(false)
    })

    closePopover = closeFn
    document.body.append(pop)
    document.addEventListener('mousedown', onOutside, true)
    document.addEventListener('keydown', onKey, true)
    input.focus()
  }

  // 누르는 순간에 캐럿 · 포커스를 옮기지 않는다(다른 칩과 같다)
  dom.addEventListener('mousedown', (event) => event.preventDefault())
  dom.addEventListener('click', () => {
    if (!canEdit()) return
    if (closePopover !== null) {
      commitRef?.(false)
      return
    }
    open()
  })

  return {
    dom,
    // 속성이 바뀌면 다시 그린다(라벨 · data-date · title 이 모두 attr 에서 나온다)
    update: () => false,
    stopEvent: () => true,
    destroy: () => closePopover?.(),
  }
}
