'use client'

/**
 * 휴지통 창 — 거르기 · 삭제 루트 목록 · 복원 · 영구 삭제 (F-11-05 · TF-1 · 정본 §3.4 [보강 TF-1])
 *
 * `trash-panel.tsx` 의 줄을 누른 뒤에야 받는다. 사이드바 옆에 뜨는 창(좁은 화면에서는 화면 폭)이고, 바깥을 누르거나 Esc 로 닫는다.
 *
 * - 목록은 **열 때 받는다** — `GET …/trash` 가 50줄씩 준다("더 보기"). 열린 채 휴지통의 수가 바뀌면 보이던 만큼 다시 받는다.
 * - 거르기 셋(지운 사람 · 마지막 편집자 · 위치)과 제목 검색은 **서버가 한다**. 셋은 AND.
 * - 빈 휴지통과 거른 결과 0건은 **다른 문구**다(F-11-05 — 같으면 사용자가 검색어를 의심하지 않는다).
 * - data source 도 여기 온다(8e-3a) — "데이터 소스 · 그 데이터베이스 이름"으로 적고 되살리기 · 영구 삭제는 그 소스의 주소로 보낸다.
 */

import { useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent as ReactKeyboardEvent, type RefObject } from 'react'
import { createPortal } from 'react-dom'
import dynamic from 'next/dynamic'
import { useRouter } from 'next/navigation'

import Link from '@/app/link'

import { formatEditStampRelative } from '@/lib/block/edit-stamp'
import { DATABASE_GLYPH, type PageIcon } from '@/lib/block/page-icon'
import { NO_TRASH_FILTERS, TRASH_ME, isTrashFiltered, trashSearchParams, type TrashFilters } from '@/lib/block/trash-query'
import { LEFT_USER } from '@/lib/database/left-user'
import { PageIconView } from './page-icon-view'
import type { TrashView } from './trash-panel'

const PeopleEditor = dynamic(() => import('./db/[databaseId]/people-editor').then((m) => m.PeopleEditor))
const PagePicker = dynamic(() => import('./ai/page-picker').then((m) => m.PagePicker))

const UNTITLED = '제목 없음'
/** 제목 검색이 서버에 가기까지의 묶음. */
const DEBOUNCE_MS = 250
const PANEL_WIDTH = 420
const CHIP = 'max-w-[12rem] truncate rounded-full border border-neutral-200 px-2 py-0.5 aria-pressed:border-blue-500 aria-pressed:bg-blue-50 aria-pressed:text-blue-700 dark:border-neutral-700 dark:aria-pressed:bg-blue-950 dark:aria-pressed:text-blue-300'
const OPTION = 'flex w-full items-center justify-between rounded px-2 py-1 text-left text-sm hover:bg-neutral-100 dark:hover:bg-neutral-800'
const FOCUSABLE = 'button:not([disabled]), input:not([disabled]), [tabindex]:not([tabindex="-1"])'

type Entry = {
  id: string
  kind: 'page' | 'database' | 'data_source'
  databaseName: string | null
  title: string
  icon: PageIcon | null
  trashedAt: string
  purgeAfter: string | null
  descendantCount: number
  /** 배포 중 옛 서버의 답에는 아래 둘이 없다. */
  deletedBy?: string
  place?: string | null
}

type Loaded = {
  /** 어느 거르기의 답인가 — null 은 아직 답이 없다. */
  readonly for: string | null
  readonly filtered: boolean
  readonly entries: readonly Entry[]
  readonly next: string | null
  /** 받은 시각 — 남은 날 · 상대 시각의 기준. */
  readonly at: number
  readonly failed: boolean
}

type Chip = 'by' | 'editor' | 'place'

const CHIP_LABEL: Readonly<Record<Chip, string>> = { by: '지운 사람', editor: '마지막 편집자', place: '위치' }

/** 남은 보관 일수. 지났으면 0. */
function daysLeft(purgeAfter: string | null, now: number): number | null {
  if (purgeAfter === null) return null
  return Math.max(0, Math.ceil((new Date(purgeAfter).getTime() - now) / 86_400_000))
}

async function fetchPage(workspaceId: string, filters: TrashFilters, cursor: string | null, signal?: AbortSignal): Promise<{ entries: Entry[]; next: string | null }> {
  const res = await fetch(`/api/workspaces/${workspaceId}/trash${trashSearchParams(filters, cursor)}`, { signal, cache: 'no-store' })
  if (!res.ok) throw new Error(`trash ${res.status}`)
  const body = (await res.json()) as { entries: Entry[]; nextCursor?: string | null }
  return { entries: body.entries, next: body.nextCursor ?? null }
}

export function TrashList({
  workspaceId,
  count,
  teamspaces,
  view,
  onView,
  message,
  onMessage,
  anchorRef,
  onClose,
}: {
  workspaceId: string
  /** 휴지통의 줄 수(거르기와 무관) — 바뀌면 다시 받는다. */
  count: number
  teamspaces: readonly { readonly id: string; readonly name: string }[]
  view: TrashView
  onView(next: TrashView): void
  message: string | null
  onMessage(value: string | null): void
  anchorRef: RefObject<HTMLButtonElement | null>
  /** `refocus` 면 여는 단추로 포커스를 돌려준다. */
  onClose(refocus: boolean): void
}) {
  const router = useRouter()
  const { filters, names } = view
  const [busyId, setBusyId] = useState<string | null>(null)
  const [picker, setPicker] = useState<Chip | null>(null)
  const [pickingPage, setPickingPage] = useState(false)
  const [q, setQ] = useState(filters.q)
  const [reload, setReload] = useState(0)
  const [loadingMore, setLoadingMore] = useState(false)
  const [loaded, setLoaded] = useState<Loaded>({ for: null, filtered: false, entries: [], next: null, at: 0, failed: false })
  const dialogRef = useRef<HTMLDivElement>(null)
  const inputRef = useRef<HTMLInputElement>(null)
  const pickerRef = useRef<HTMLDivElement>(null)
  const chipRefs = useRef<Partial<Record<Chip, HTMLButtonElement | null>>>({})
  /** 다시 받을 때 보이던 만큼 — 거르기가 바뀌면 첫 쪽부터. */
  const shownRef = useRef({ key: '', length: 0 })
  /** 첫 쪽을 다시 받기 시작하면 오른다 — 늦게 온 "더 보기" 답을 버린다. */
  const generationRef = useRef(0)

  useEffect(() => {
    const timer = setTimeout(() => setQ(filters.q), DEBOUNCE_MS)
    return () => clearTimeout(timer)
  }, [filters.q])

  const asked: TrashFilters = { ...filters, q: q.trim() }
  const key = trashSearchParams(asked)

  useEffect(() => {
    const stop = new AbortController()
    generationRef.current += 1
    const want = shownRef.current.key === key ? shownRef.current.length : 0
    const current: TrashFilters = { ...NO_TRASH_FILTERS, ...Object.fromEntries(new URLSearchParams(key)) }
    void (async () => {
      try {
        let page = await fetchPage(workspaceId, current, null, stop.signal)
        const entries = [...page.entries]
        while (entries.length < want && page.next !== null) {
          page = await fetchPage(workspaceId, current, page.next, stop.signal)
          entries.push(...page.entries)
        }
        shownRef.current = { key, length: entries.length }
        setLoaded({ for: key, filtered: isTrashFiltered(current), entries, next: page.next, at: Date.now(), failed: false })
      } catch {
        if (!stop.signal.aborted) setLoaded((old) => ({ ...old, for: key, filtered: isTrashFiltered(current), failed: true }))
      }
    })()
    return () => stop.abort()
  }, [workspaceId, key, count, reload])

  const loadMore = async () => {
    if (loaded.next === null || loadingMore) return
    const generation = generationRef.current
    setLoadingMore(true)
    try {
      const page = await fetchPage(workspaceId, asked, loaded.next)
      if (generation !== generationRef.current) return
      const entries = [...loaded.entries, ...page.entries]
      shownRef.current = { key, length: entries.length }
      setLoaded((old) => ({ ...old, entries, next: page.next }))
    } catch {
      if (generation === generationRef.current) onMessage('더 불러오지 못했습니다.')
    } finally {
      setLoadingMore(false)
    }
  }

  // ── 창 ──
  // 연 직후 포커스는 검색칸(없으면 창)
  useLayoutEffect(() => {
    ;(inputRef.current ?? dialogRef.current)?.focus()
  }, [])

  // 사이드바 옆에 세운다 — 좁은 화면에서는 화면 폭
  useLayoutEffect(() => {
    const box = dialogRef.current
    const nav = anchorRef.current?.closest('nav') ?? null
    const place = () => {
      if (box === null) return
      const narrow = window.innerWidth < 768
      const right = nav?.getBoundingClientRect().right ?? 0
      box.style.left = narrow ? '0px' : `${Math.max(8, Math.min(right + 8, window.innerWidth - PANEL_WIDTH - 8))}px`
    }
    place()
    window.addEventListener('resize', place)
    const observer = new ResizeObserver(place)
    if (nav !== null) observer.observe(nav)
    return () => {
      window.removeEventListener('resize', place)
      observer.disconnect()
    }
  }, [anchorRef])

  const closeRef = useRef(onClose)
  const pickerStateRef = useRef(picker)
  useLayoutEffect(() => {
    closeRef.current = onClose
    pickerStateRef.current = picker
  })

  useEffect(() => {
    const inside = (node: EventTarget | null): boolean => node instanceof Node && (dialogRef.current?.contains(node) === true || anchorRef.current?.contains(node) === true)
    const outside = (event: Event) => {
      if (!inside(event.target)) closeRef.current(false)
    }
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || event.isComposing) return
      if (!inside(event.target) && event.target !== document.body) return
      event.preventDefault()
      event.stopPropagation()
      const open = pickerStateRef.current
      if (open === null) closeRef.current(true)
      else {
        setPicker(null)
        chipRefs.current[open]?.focus()
      }
    }
    document.addEventListener('pointerdown', outside, true)
    document.addEventListener('focusin', outside)
    window.addEventListener('keydown', onKey, true)
    return () => {
      document.removeEventListener('pointerdown', outside, true)
      document.removeEventListener('focusin', outside)
      window.removeEventListener('keydown', onKey, true)
    }
  }, [anchorRef])

  // 창의 끝에서 Tab 하면 닫고 여는 단추로 — 몸(body) 끝에 그려서 그대로 두면 브라우저 밖으로 나간다
  const onTab = (event: ReactKeyboardEvent<HTMLDivElement>) => {
    event.stopPropagation()
    if (event.key !== 'Tab') return
    const items = [...event.currentTarget.querySelectorAll<HTMLElement>(FOCUSABLE)]
    const edge = event.shiftKey ? items[0] : items.at(-1)
    if (edge !== undefined && document.activeElement !== edge && !(event.shiftKey && document.activeElement === event.currentTarget)) return
    event.preventDefault()
    onClose(true)
  }

  // ── 거르기 ──
  const patch = (next: Partial<TrashFilters>, known: Record<string, string> = {}) => onView({ filters: { ...filters, ...next }, names: { ...names, ...known } })
  const closePicker = (chip: Chip) => {
    setPicker(null)
    setPickingPage(false)
    chipRefs.current[chip]?.focus()
  }
  const personName = (value: string): string => (value === TRASH_ME ? '나' : (names[value] ?? LEFT_USER))
  const chosen = (chip: Chip): string | null => {
    if (chip === 'by') return filters.by === null ? null : personName(filters.by)
    if (chip === 'editor') return filters.editor === null ? null : personName(filters.editor)
    if (filters.teamspace !== null) return teamspaces.find((t) => t.id === filters.teamspace)?.name ?? '팀스페이스'
    if (filters.in === null) return null
    if (filters.in === 'private') return '개인 페이지'
    if (filters.in === 'workspace') return '워크스페이스 페이지'
    return `${names[filters.in] || UNTITLED} 안`
  }
  const clear = (chip: Chip) => {
    patch(chip === 'place' ? { in: null, teamspace: null } : { [chip]: null })
    closePicker(chip)
  }
  const pickPlace = (next: Pick<TrashFilters, 'in' | 'teamspace'>, known: Record<string, string> = {}) => {
    patch(next, known)
    closePicker('place')
  }

  useLayoutEffect(() => {
    if (picker === 'place' && !pickingPage) pickerRef.current?.querySelector<HTMLElement>('button')?.focus()
  }, [picker, pickingPage])

  const act = async (entry: Entry, kind: 'restore' | 'purge') => {
    // 영구 삭제는 되돌릴 수 없다 — 여기만 확인을 받는다.
    if (kind === 'purge' && !window.confirm('영구 삭제하면 목록에서 사라집니다. 계속할까요?')) return
    setBusyId(entry.id)
    onMessage(null)
    // 누른 단추는 줄과 함께 사라진다 — 포커스를 창에 둔다
    dialogRef.current?.focus()
    try {
      const resource = entry.kind === 'data_source' ? 'data-sources' : 'pages'
      const res = await fetch(`/api/workspaces/${workspaceId}/${resource}/${entry.id}/trash`, { method: kind === 'restore' ? 'DELETE' : 'PUT' })
      const data = await res.json()
      if (!res.ok) {
        onMessage(data.message ?? '처리하지 못했습니다.')
        return
      }
      if (kind === 'restore') onMessage(data.reparented === true ? '원래 위치가 사라져 최상위로 복원했습니다.' : '복원했습니다.')
      setLoaded((old) => ({ ...old, entries: old.entries.filter((e) => e.id !== entry.id) }))
      shownRef.current = { key, length: Math.max(0, shownRef.current.length - 1) }
      setReload((n) => n + 1)
      router.refresh()
    } catch {
      onMessage('연결에 실패했습니다.')
    } finally {
      setBusyId(null)
    }
  }

  const timeZone = Intl.DateTimeFormat().resolvedOptions().timeZone
  const filtering = isTrashFiltered(filters)
  const stale = loaded.for !== key || q !== filters.q

  return createPortal(
    <div
      ref={dialogRef}
      role="dialog"
      aria-label="휴지통"
      data-testid="trash-panel"
      tabIndex={-1}
      onKeyDown={onTab}
      // 거르기 칸이 서면 높이를 고정한다 — 창이 아래에 붙어 있어, 결과 수를 따라 줄면 치는 사이 검색칸과 칩이 움직인다
      className={`popover-surface fixed bottom-0 left-0 z-50 flex max-h-[70vh] w-full flex-col gap-2 p-2 text-sm text-neutral-800 outline-none md:bottom-2 md:w-[420px] dark:text-neutral-200 ${count > 0 || filtering ? 'h-[70vh] md:h-[min(70vh,30rem)]' : ''}`}
    >
      {(count > 0 || filtering) && (
        <>
          <input
            ref={inputRef}
            value={filters.q}
            onChange={(e) => patch({ q: e.target.value })}
            placeholder="삭제된 페이지 검색"
            aria-label="휴지통 검색"
            autoComplete="off"
            className="w-full flex-none rounded border border-neutral-300 bg-transparent px-2 py-1 text-sm outline-none focus:border-neutral-900 dark:border-neutral-700 dark:focus:border-neutral-300"
          />
          <div className="flex flex-none flex-wrap items-center gap-1 text-xs" data-testid="trash-filters">
            {(['by', 'editor', 'place'] as const).map((chip) => {
              const value = chosen(chip)
              return (
                <span key={chip} className="flex items-center">
                  <button
                    ref={(el) => {
                      chipRefs.current[chip] = el
                    }}
                    type="button"
                    aria-pressed={value !== null}
                    aria-expanded={picker === chip}
                    data-testid={`trash-filter-${chip}`}
                    onMouseDown={(e) => e.preventDefault()}
                    onClick={() => {
                      setPickingPage(false)
                      setPicker((p) => (p === chip ? null : chip))
                    }}
                    className={CHIP}
                  >
                    {CHIP_LABEL[chip]}
                    {value !== null && `: ${value}`} ▾
                  </button>
                  {value !== null && (
                    <button type="button" aria-label={`${CHIP_LABEL[chip]} 거르기 지우기`} data-testid={`trash-filter-${chip}-remove`} onClick={() => clear(chip)} className="rounded px-1 text-neutral-400 hover:text-neutral-700 dark:hover:text-neutral-200">
                      ×
                    </button>
                  )}
                </span>
              )
            })}
          </div>
        </>
      )}

      {picker !== null && (
        <div
          ref={pickerRef}
          data-testid="trash-picker"
          data-filter={picker}
          onBlur={(event) => {
            if (event.relatedTarget !== null && !event.currentTarget.contains(event.relatedTarget as Node)) setPicker(null)
          }}
          className="max-h-64 flex-none overflow-auto"
        >
          {picker !== 'place' ? (
            <PeopleEditor
              // 다른 거르기로 바꾸면 새로 — 찾던 말을 넘기지 않고 입력이 포커스를 받는다
              key={picker}
              inline
              workspaceId={workspaceId}
              current={filters[picker] === null || filters[picker] === TRASH_ME ? [] : [filters[picker]!]}
              names={names}
              leading={
                <button
                  type="button"
                  data-testid="trash-person-me"
                  data-picked={filters[picker] === TRASH_ME || undefined}
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={() => {
                    patch({ [picker]: filters[picker] === TRASH_ME ? null : TRASH_ME })
                    closePicker(picker)
                  }}
                  className={OPTION}
                >
                  <span>나</span>
                  {filters[picker] === TRASH_ME && <span aria-hidden>✓</span>}
                </button>
              }
              onChange={(ids, known) => {
                // 한 사람 — 새로 든 사람이 값이다. 고른 사람을 다시 고르면 푼다
                const current = filters[picker]
                patch({ [picker]: ids.find((id) => id !== current) ?? null }, known)
                closePicker(picker)
              }}
            />
          ) : pickingPage ? (
            <PagePicker
              workspaceId={workspaceId}
              testId="trash-page-picker"
              cancelLabel="뒤로"
              onCancel={() => setPickingPage(false)}
              onPick={(page) => pickPlace({ in: page.id, teamspace: null }, { [page.id]: page.title })}
            />
          ) : (
            <ul aria-label="위치" className="rounded-md border border-neutral-200 p-1 dark:border-neutral-700">
              {teamspaces.map((t) => (
                <li key={t.id}>
                  <button type="button" data-testid="trash-place-option" data-place={t.id} onClick={() => pickPlace({ in: null, teamspace: t.id })} className={OPTION}>
                    <span className="truncate">{t.name}</span>
                    <span className="text-xs text-neutral-400">팀스페이스</span>
                  </button>
                </li>
              ))}
              {(['private', 'workspace'] as const).map((section) => (
                <li key={section}>
                  <button type="button" data-testid="trash-place-option" data-place={section} onClick={() => pickPlace({ in: section, teamspace: null })} className={OPTION}>
                    {section === 'private' ? '개인 페이지' : '워크스페이스 페이지'}
                  </button>
                </li>
              ))}
              <li>
                <button type="button" data-testid="trash-place-option" data-place="page" onClick={() => setPickingPage(true)} className={OPTION}>
                  페이지 안에서 고르기…
                </button>
              </li>
            </ul>
          )}
        </div>
      )}

      <div className="min-h-0 flex-1 overflow-auto" aria-busy={stale} data-testid="trash-results">
        {loaded.for === null ? (
          <p className="px-2 py-4 text-center text-neutral-400" data-testid="trash-loading">
            불러오는 중…
          </p>
        ) : loaded.failed ? (
          <p role="alert" className="px-2 py-2 text-center text-red-600 dark:text-red-400" data-testid="trash-error">
            휴지통을 불러오지 못했습니다.{' '}
            <button type="button" data-testid="trash-retry" onClick={() => setReload((n) => n + 1)} className="underline">
              다시 시도
            </button>
          </p>
        ) : loaded.entries.length === 0 && loaded.next === null ? (
          loaded.filtered ? (
            // ★ 빈 휴지통과 다른 문구여야 한다 — 같으면 사용자가 검색어를 의심하지 않는다.
            <div className="px-2 py-4 text-center text-neutral-400" data-testid="trash-no-match">
              <p>검색 결과가 없습니다</p>
              <button
                type="button"
                data-testid="trash-filter-clear"
                onClick={() => {
                  onView({ filters: NO_TRASH_FILTERS, names })
                  setPicker(null)
                  inputRef.current?.focus()
                }}
                className="mt-1 underline"
              >
                거르기 지우기
              </button>
            </div>
          ) : (
            <p className="px-2 py-4 text-center text-neutral-400" data-testid="trash-empty">
              휴지통이 비어 있습니다
            </p>
          )
        ) : null}

        {loaded.entries.length > 0 && (
          <ul aria-label="지운 것" className="divide-y divide-neutral-200 dark:divide-neutral-800">
            {loaded.entries.map((e) => {
              const left = daysLeft(e.purgeAfter, loaded.at)
              return (
                <li key={e.id} data-testid="trash-entry" data-trash-kind={e.kind} data-trash-id={e.id} className="flex items-start justify-between gap-2 px-1 py-2">
                  <div className="min-w-0">
                    <p className="truncate text-sm">
                      <PageIconView icon={e.icon} fallback {...(e.kind === 'page' ? {} : { glyph: DATABASE_GLYPH })} className="mr-1.5 align-[-0.125em]" />
                      {/* 페이지 줄은 열어 본다(TV-1 — 읽기 전용) · 데이터베이스 · 데이터 소스는 아직 열지 않는다. 창은 그대로 둔다 */}
                      {e.kind === 'page' ? (
                        <Link href={`/w/${workspaceId}/${e.id}`} data-testid="trash-entry-open" className="hover:underline">
                          {e.title || UNTITLED}
                        </Link>
                      ) : (
                        e.title || UNTITLED
                      )}
                    </p>
                    <p className="break-words break-keep text-xs text-neutral-400" data-testid="trash-entry-meta">
                      {e.kind === 'data_source' && `데이터 소스 · ${e.databaseName || UNTITLED} · `}
                      {/* 데이터베이스(T-2) — 함께 간 것은 그 항목(행)과 하위 페이지다 */}
                      {e.kind === 'database' && '데이터베이스 · '}
                      {e.descendantCount > 0 && (e.kind === 'page' ? `하위 ${e.descendantCount}개 포함 · ` : `항목 ${e.descendantCount}개 포함 · `)}
                      {typeof e.place === 'string' && (
                        <>
                          <span data-testid="trash-entry-place">{e.place}</span>
                          {' · '}
                        </>
                      )}
                      {e.deletedBy !== undefined && (
                        <>
                          <span data-testid="trash-entry-by">{e.deletedBy}</span>
                          {' · '}
                        </>
                      )}
                      <span data-testid="trash-entry-when" className="whitespace-nowrap">
                        {formatEditStampRelative(new Date(e.trashedAt), new Date(loaded.at), timeZone)}
                      </span>
                      {' · '}
                      <span className="whitespace-nowrap">{left === null ? '보관 기한 없음' : `${left}일 남음`}</span>
                    </p>
                  </div>
                  <div className="flex flex-none gap-1">
                    <button type="button" disabled={busyId === e.id} data-testid="trash-restore" onClick={() => void act(e, 'restore')} className="rounded border border-neutral-300 px-2 py-1 text-xs disabled:opacity-40 dark:border-neutral-700">
                      복원
                    </button>
                    <button type="button" disabled={busyId === e.id} data-testid="trash-purge" onClick={() => void act(e, 'purge')} className="rounded border border-red-300 px-2 py-1 text-xs text-red-600 disabled:opacity-40 dark:border-red-900 dark:text-red-400">
                      영구 삭제
                    </button>
                  </div>
                </li>
              )
            })}
          </ul>
        )}

        {loaded.next !== null && !loaded.failed && (
          <button type="button" data-testid="trash-more" disabled={loadingMore || stale} onClick={() => void loadMore()} className="w-full rounded px-2 py-1.5 text-neutral-500 hover:bg-neutral-100 disabled:opacity-40 dark:hover:bg-neutral-800">
            더 보기
          </button>
        )}
      </div>

      {message && (
        <p role="status" className="flex-none px-1 text-xs text-neutral-500">
          {message}
        </p>
      )}
    </div>,
    document.body,
  )
}
