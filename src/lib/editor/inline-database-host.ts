/**
 * 본문 안의 표의 자리 — 표가 사는 요소 하나를 노드 뷰 사이로 옮긴다 (IB-1b · F-04-14 · 정본 §3.5 [보강 IB-1])
 *
 * 노드 뷰는 자주 통째로 다시 만들어진다 — 이름 맵이 바뀌면(`setProps({ nodeViews })`) · 블록을 옮기면 · 협업 문서를 다시 열면. 표를 노드 뷰의 것으로
 * 두면 그때마다 치던 칸 · 펼친 행 · 불러온 행이 사라진다. 그래서 표는 **데이터베이스마다 하나인 container** 에 살고(React 포털 —
 * `inline-databases.tsx`), 노드 뷰는 그것을 자기 상자에 끼울 뿐이다. 한 본문에 같은 것이 둘일 수 없다(블록 id 가 곧 데이터베이스 id 다).
 *
 * ── 옮기기 ──
 * 떼었다 붙이면 브라우저가 포커스를 뗀다 — 치던 칸이 닫히고, 이어서 친 글이 본문으로 샌다(재 봤다). 새 노드 뷰의 상자는 편집기가 다 그린 뒤에야
 * 문서에 붙으므로 container 를 **문서에 붙은 채로** 잠깐 비켜 세웠다가(`park`) 마이크로태스크에서 새 상자로 옮긴다(`settle` — 칠해지기 전이다).
 * 두 번 다 `moveBefore` 라 포커스 · 글 선택 · 조합 · 가로 스크롤이 그대로다. 그것이 없는 브라우저는 떼는 동안의 포커스 사건을 듣는 이에게 보내지 않고
 * (표가 편집을 닫지 않게) 붙인 뒤 되돌린다 — 조합만 잃는다.
 *
 * ── 모양 ──
 * `loading` 읽는 중 · `table` React 가 세운 것(탭 줄과 그 아래의 표 — IB-2a) · `preview` 떨어지는 길(노드 뷰가 상자를 통째로 쓰는 읽기 전용 미리보기 —
 * 읽기 실패 · 없어진 것). 그리다 던진 뷰는 떨어지지 않는다 — 탭 줄을 둔 채 그 아래에 같은 미리보기를 고른 뷰의 것으로 그린다(`preview()` — 그리는 이는
 * 노드 뷰 하나다).
 *
 * React 를 모른다(`node-views.ts` 와 같다). ⚠ 브라우저에서만 돈다(`document` 를 쓴다 — 만들기만은 서버 렌더에서도 된다).
 */

export type InlineDatabaseMode = 'loading' | 'table' | 'preview'

/** 노드 뷰가 주는 자리. */
export type InlineDatabaseSlot = {
  readonly box: HTMLElement
  /**
   * 읽기 전용 미리보기를 `into` 에 그린다 — `viewId` 가 null 이면 첫 뷰. 늦게 온 답은 `live()` 가 거짓이면 그리지 않는다(그사이 표가 섰거나 다른 노드
   * 뷰가 받았다).
   */
  readonly preview: (into: HTMLElement, viewId: string | null, live: () => boolean) => void
  /** 이 블록을 고르고 편집기로 돌아간다. */
  readonly leave: () => void
  /** 골라진 블록을 푼다 — 표 안으로 포커스가 들었다(IB-5b). 글의 캐럿 · 선택은 건드리지 않고 포커스도 가져오지 않는다. */
  readonly release: () => void
}

/**
 * 본문 안의 표 하나의 "전체 폭"(FW-1 · F-04-14) — React 쪽이 서 있는 동안 내놓는다.
 * `on` 지금 보이는 값(낙관적으로 바꾼 것 포함 · 메뉴의 표시) · `scoped` 그 폭을 실제로 편다(본문 칸이 폭의 기준이 되는 화면 — 피크 안의 본문은 이미 창 폭에서
 * 여백만 남아 펴 줄 것이 없다) · `set` 바꾸는 길(null 이면 바꿀 수 없다 — 권한 없음 · 잠김 · 제안 모드 · 메뉴에 항목이 서지 않는다).
 */
export type InlineWide = {
  readonly on: boolean
  readonly scoped: boolean
  readonly set: ((on: boolean) => void) | null
  /**
   * "페이지로 바꾸기"(TI-1)가 이 사람에게 서는가 — 구조를 고칠 수 있고 · 잠기지 않았고 · 제안 모드가 아니고 · 연결된 데이터베이스가 아닐 때(`canSetInline`). 표시용이다 — 서버가 다시 묻는다.
   * 링크 한 줄(C)은 호스트에 붙지 않으므로 그쪽 항목은 이 값을 쓰지 않는다(`block-menu.tsx`).
   */
  readonly page: boolean
}

/** React 가 세울 것 하나 — 화면에 한 번이라도 든 데이터베이스. */
export type InlineDatabaseEntry = { readonly id: string; readonly container: HTMLElement; readonly visible: boolean }

export type InlineDatabaseHost = {
  /** 노드 뷰가 섰다 — 돌려준 함수는 그 노드 뷰가 사라질 때 부른다. */
  attach(id: string, slot: InlineDatabaseSlot): () => void
  /** 편집기를 통째로 버리고 다시 만들기 바로 앞 — 표들을 비켜 세운다(편집기가 DOM 을 먼저 떼고 노드 뷰에 알린다). */
  parkAll(): void
  /** 지금 포커스가 본문 안의 표에 있는가. */
  focused(): boolean
  /** 표의 첫 칸 · 첫 카드(없으면 첫 단추나 고른 탭)로 들어간다 — 아무것도 서 있지 않으면(읽는 중 · 떨어지는 길) false. */
  enter(id: string): boolean
  /** 표에서 나와 그 블록을 고른다. */
  leave(id: string): void
  /** React 쪽이 정한 모양을 그린다. */
  show(id: string, mode: InlineDatabaseMode): void
  /**
   * "전체 폭"을 내놓는다(FW-1) — 노드 뷰의 바깥 상자에 `data-wide` 가 서고(CSS 가 폭을 편다 · `editor.css`) 블록 메뉴가 `wideOf` 로 읽는다. null 이면 거둔다.
   * 속성은 노드 뷰가 다시 만들어져도 다시 선다(떼었다 붙이는 사이 · 맵이 바뀔 때). 노드 뷰는 `ignoreMutation` 이라 편집기가 이 속성을 문서 변경으로 읽지 않는다.
   */
  wide(id: string, next: InlineWide | null): void
  wideOf(id: string): InlineWide | null
  /** 그 뷰의 읽기 전용 미리보기를 React 가 낸 자리에 그린다(`InlineDatabaseSlot.preview`). */
  preview(id: string, into: HTMLElement, viewId: string, live: () => boolean): void
  subscribe(listener: () => void): () => void
  entries(): readonly InlineDatabaseEntry[]
}

type Entry = {
  readonly id: string
  readonly container: HTMLElement
  slot: InlineDatabaseSlot | null
  /** 마지막 노드 뷰의 그리는 손 — 노드 뷰 사이(옮기는 중)에도 미리보기를 청할 수 있게. */
  draw: Pick<InlineDatabaseSlot, 'preview'> | null
  mode: InlineDatabaseMode
  /** React 가 내놓은 "전체 폭"(FW-1). */
  wide: InlineWide | null
  /** 화면에 한 번이라도 들었다 — 그때부터 React 가 세운다(04 F-04-14 *"뷰포트 진입 시에만 쿼리"*). */
  seen: boolean
  visible: boolean
  observer: IntersectionObserver | null
  /** 비켜 세운 자리 · 그때의 높이 · 포커스 되돌리기 — 옮기는 중에만 있다. */
  parked: { readonly lot: HTMLElement; readonly height: number; readonly restore: () => void } | null
}

const FOCUS_EVENTS = ['blur', 'focusout', 'focus', 'focusin'] as const

/** 붙어 있는 자리끼리는 상태를 지키며 옮긴다(머리말). `moveBefore` 는 떼어진 노드 · 떼어진 부모에는 던진다. */
function move(container: HTMLElement, parent: HTMLElement & { moveBefore?: (node: Node, child: Node | null) => void }): void {
  if (parent.moveBefore !== undefined && container.isConnected && parent.isConnected) {
    parent.moveBefore(container, null)
    return
  }
  const hush = (event: Event): void => event.stopImmediatePropagation()
  for (const type of FOCUS_EVENTS) window.addEventListener(type, hush, true)
  parent.append(container)
  for (const type of FOCUS_EVENTS) window.removeEventListener(type, hush, true)
}

/** 옮기는 사이 자리를 잃는 틀 — 타임라인 · 차트는 세로로도 구른다(IB-5b). */
const SCROLLERS = ['db-table-scroll', 'db-board', 'db-view-tabs', 'timeline-scroll', 'inline-db-chart'].map((id) => `[data-testid="${id}"]`).join()

/** 포커스 · 글 선택 · 스크롤을 적어 둔다 — 돌려준 함수가 잃은 것만 되돌린다. */
function remember(container: HTMLElement): () => void {
  const active = document.activeElement
  const focused = active instanceof HTMLElement && container.contains(active) ? active : null
  const field = focused instanceof HTMLInputElement || focused instanceof HTMLTextAreaElement ? focused : null
  // 날짜 같은 입력칸은 글 선택이 없다(null)
  const from = field?.selectionStart ?? null
  const to = field?.selectionEnd ?? null
  const scrolled = [...container.querySelectorAll<HTMLElement>(SCROLLERS)].map((el) => ({ el, left: el.scrollLeft, top: el.scrollTop }))
  return () => {
    for (const { el, left, top } of scrolled) {
      if (el.scrollLeft !== left) el.scrollLeft = left
      if (el.scrollTop !== top) el.scrollTop = top
    }
    if (focused === null || document.activeElement === focused) return
    focused.focus({ preventScroll: true })
    if (field !== null && from !== null) field.setSelectionRange(from, to ?? from)
  }
}

export function createInlineDatabaseHost(): InlineDatabaseHost {
  const all = new Map<string, Entry>()
  const listeners = new Set<() => void>()
  let snapshot: readonly InlineDatabaseEntry[] = []

  const emit = (): void => {
    snapshot = [...all.values()].filter((e) => e.seen).map(({ id, container, visible }) => ({ id, container, visible }))
    for (const listener of listeners) listener()
  }

  const create = (id: string): Entry => {
    const container = document.createElement('div')
    container.className = 'blk-inline-db'
    // 없으면 빈 자리를 누를 때 포커스가 편집 호스트로 튀어, 이어서 친 글이 본문에 들어간다(재 봤다)
    container.tabIndex = -1
    const entry: Entry = { id, container, slot: null, draw: null, mode: 'loading', wide: null, seen: false, visible: false, observer: null, parked: null }
    // 편집기는 포커스를 잃어도 고른 블록을 그대로 둔다 — 누름 · Enter · Tab 어느 길로 들어도 여기를 지난다
    container.addEventListener('focusin', () => entry.slot?.release())
    // 누르는 순간에도 — 손잡이(⋮⋮)로 고르면 브라우저의 선택이 이 블록을 통째로 덮고, 크롬은 포커스가 든 편집기 안의 **선택된** 단추를 누르면 포커스를 옮기지
    // 않는다(선택을 끌 수 있게 미룬다). 그러면 위의 `focusin` 이 오지 않아 파란 바탕이 남는다. 기본 동작 앞(캡처)에서 풀면 포커스도 누른 것으로 간다
    container.addEventListener('mousedown', () => entry.slot?.release(), true)
    all.set(id, entry)
    return entry
  }

  /** 노드 뷰의 바깥 상자(`box` 의 부모)에 폭 표지를 단다 — 지금 상자에(상자가 바뀌면 다시). */
  const markWide = (entry: Entry): void => {
    const outer = entry.slot?.box.parentElement
    if (outer == null) return
    if (entry.wide?.on === true && entry.wide.scoped) outer.dataset.wide = ''
    else delete outer.dataset.wide
  }

  /** 지금 모양을 지금 상자에. */
  const paint = (entry: Entry): void => {
    const { slot, container, mode } = entry
    if (slot === null) return
    const { box } = slot
    markWide(entry)
    if (mode === 'preview') {
      slot.preview(box, null, () => entry.slot === slot && entry.mode === 'preview')
      return
    }
    box.dataset.state = mode === 'table' ? 'ready' : 'loading'
    for (const child of [...box.childNodes]) if (child !== container) child.remove()
    if (mode === 'loading') box.prepend('불러오는 중…')
    if (container.parentNode !== box) move(container, box)
  }

  const park = (entry: Entry): void => {
    const { container } = entry
    if (entry.parked !== null || !container.isConnected) return
    const lot = document.createElement('div')
    // 폭이 달라지면 그 사이에 잰 자리에서 가로 스크롤이 잘린다 — 같은 폭으로 세운다
    lot.style.cssText = `position:absolute;top:0;left:0;width:${container.offsetWidth}px`
    document.body.append(lot)
    entry.parked = { lot, height: container.offsetHeight, restore: remember(container) }
    move(container, lot)
  }

  const settle = (entry: Entry): void => {
    const { parked, slot } = entry
    if (parked === null || slot === null) return
    entry.parked = null
    paint(entry)
    slot.box.style.minHeight = ''
    parked.restore()
    parked.lot.remove()
  }

  const drop = (entry: Entry): void => {
    all.delete(entry.id)
    entry.parked?.lot.remove()
    emit()
  }

  const watch = (entry: Entry, box: HTMLElement): void => {
    entry.observer?.disconnect()
    entry.observer = new IntersectionObserver((records) => {
      const visible = records[records.length - 1]?.isIntersecting === true
      if (visible === entry.visible) return
      entry.visible = visible
      entry.seen ||= visible
      if (entry.seen) emit()
    })
    entry.observer.observe(box)
  }

  return {
    attach: (id, slot) => {
      const entry = all.get(id) ?? create(id)
      // 옛 상자에 있으면 편집기가 곧 그 상자를 떼어 낸다 — 먼저 비켜 세우고, 새 상자가 붙은 뒤 옮긴다
      park(entry)
      entry.slot = entry.draw = slot
      watch(entry, slot.box)
      if (entry.parked === null) paint(entry)
      else {
        // 그사이 문서가 짧아져 화면이 튀지 않게 높이를 잡아 둔다
        slot.box.style.minHeight = `${entry.parked.height}px`
        queueMicrotask(() => settle(entry))
      }
      return () => {
        // 새 노드 뷰가 먼저 받았다 — 할 일이 없다
        if (entry.slot !== slot) return
        park(entry)
        entry.slot = null
        entry.observer?.disconnect()
        // 같은 자리에서 곧 다시 만들어지지 않으면(블록이 지워졌다) 내린다
        setTimeout(() => {
          if (entry.slot === null && all.get(id) === entry) drop(entry)
        }, 0)
      }
    },
    parkAll: () => {
      for (const entry of all.values()) park(entry)
    },
    focused: () => document.activeElement?.closest('.blk-inline-db') != null,
    enter: (id) => {
      const entry = all.get(id)
      if (entry === undefined || entry.mode !== 'table') return false
      // 첫 칸 · 첫 카드(캘린더 · 타임라인은 첫 막대 · 지도는 첫 핀 — IB-5b) · 행이 없으면 "새로 만들기"나 첫 단추 · 그것도 없으면(볼 수만 있다 · 차트 ·
      // 폼) 고른 탭 · 탭 줄도 없으면 자리. 표의 roving tabindex 를 따르지 않는다 — 그쪽은 마지막에 본 칸이다. 그룹 · 보드의 가로줄(IB-2b · IB-5a)이면
      // 첫 덩이가 접혀 있을 때 그 머리의 펼침 단추 · 아니면 펼친 덩이에서 같은 차례로 찾는다
      const open = ':not([data-collapsed] *)'
      for (const sel of [
        '[data-testid="db-group"][data-collapsed]:first-child [data-testid="db-group-toggle"]',
        '[data-testid="db-lane"][data-collapsed]:first-child [data-testid="db-lane-toggle"]',
        `[data-testid="db-table"] td[data-cell="0:0"]${open}`,
        `[data-testid="db-board-card"]${open}`,
        `[data-testid="db-gallery-open"]${open}`,
        '[data-testid="db-cal-event-open"]',
        '[data-testid="timeline-bar"]',
        '[data-testid="db-map-pin"]',
        `[data-testid="db-add-row"]${open}`,
        `[data-testid="db-board-add"]${open}`,
        `[data-testid="db-gallery-add"]${open}`,
        '[data-testid="db-cal-prev"]',
        '[data-testid="timeline-prev"]',
        '[data-testid="db-map"]',
        '[data-testid="db-view-tab"][aria-current]',
      ]) {
        const found = entry.container.querySelector<HTMLElement>(sel)
        if (found === null) continue
        found.focus()
        return true
      }
      entry.container.focus()
      return true
    },
    leave: (id) => all.get(id)?.slot?.leave(),
    show: (id, mode) => {
      const entry = all.get(id)
      if (entry === undefined) return
      entry.mode = mode
      // 옮기는 중이면 새 상자에 놓을 때 이 모양으로 그린다
      if (entry.parked === null) paint(entry)
    },
    wide: (id, next) => {
      const entry = all.get(id)
      if (entry === undefined) return
      entry.wide = next
      markWide(entry)
    },
    wideOf: (id) => all.get(id)?.wide ?? null,
    preview: (id, into, viewId, live) => all.get(id)?.draw?.preview(into, viewId, live),
    subscribe: (listener) => {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
    entries: () => snapshot,
  }
}
