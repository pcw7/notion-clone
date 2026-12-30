'use client'

/**
 * 인박스 목록 — F-11-07 (코멘트 4조각)
 *
 * ──────────────────────────────────────────────────────────────────────
 * 한 줄이 행 **여럿**이다
 * ──────────────────────────────────────────────────────────────────────
 *
 * 병합은 조회 시점이다(불변식 N2). 화면이 보는 한 줄은 같은 스레드의 알림 여럿이 접힌 것이고, 서버가 그 행 id 들을
 * `notificationIds` 로 함께 준다. 읽음 · 보관은 **그 전부**에 건다 — 한 행만 고치면 "읽었는데 배지는 그대로"가 된다.
 *
 * ──────────────────────────────────────────────────────────────────────
 * 필터 넷은 서버가 가른다
 * ──────────────────────────────────────────────────────────────────────
 *
 * `read_at` 과 `archived_at` 이 따로인 이유가 그것이다(정본 §3.8). 받아 온 목록을 화면에서 다시 거르지 않는다 —
 * 거르는 규칙이 두 벌이면 "보관했는데 아직 보인다"가 생긴다.
 *
 * 지운 코멘트의 미리보기는 서버가 `null` 로 준다(§3.3-133). 여기서 옛 내용을 기억해 두지 않는다.
 *
 * ──────────────────────────────────────────────────────────────────────
 * 마지막 요청의 답만 받는다
 * ──────────────────────────────────────────────────────────────────────
 *
 * "읽음"을 누르고 곧바로 다른 필터를 누르면 두 다시 읽기가 엇갈린다 — 늦게 온 옛 필터의 답이 지금 필터의 목록을 덮으면 "안 읽음"에
 * 읽은 알림이 선다(전체 e2e 가 찾았다). 다시 읽기마다 번호를 매겨 마지막 것만 받고, 표시 뒤의 다시 읽기는 **지금** 필터로 한다.
 *
 * ──────────────────────────────────────────────────────────────────────
 * 무한 스크롤 (10n-69 · HANDOFF §3.2-302)
 * ──────────────────────────────────────────────────────────────────────
 *
 * 11 *"패널 … 무한 스크롤"*. 목록 끝의 "더 보기" 단추가 화면에 들어오면 저절로 다음 쪽을 받는다(눌러도 된다 — 키보드 · 보조 기술).
 * 다음 쪽은 다시 읽기 번호를 **올리지 않는다** — 다시 읽기(필터 · 읽음 · 보관)가 그 사이에 오면 늦게 온 다음 쪽은 버린다(옛 목록의 뒤다).
 * 읽음 · 보관 뒤의 다시 읽기는 **펼친 만큼**을 받는다 — 첫 쪽만 다시 받으면 읽던 자리가 사라진다. 같은 줄이 두 번 오면(쪽 사이에 새
 * 알림이 와 줄이 밀렸다) 한 번만 둔다.
 *
 * ──────────────────────────────────────────────────────────────────────
 * 페이지마다 묶고 접는다 (IG-1 · 정본 §3.8 [보강 IG-1])
 * ──────────────────────────────────────────────────────────────────────
 *
 * 묶는 규칙은 `inbox-groups.ts`, 접힘의 기억은 `use-folded-pages.ts`. 머리의 "모두 읽음" · "모두 보관" · "알림 끄기" 는 **페이지의 일**이라
 * 불러온 줄이 아니라 그 페이지의 내 알림 전부에 건다(`pageId` 로 보낸다). 머리의 수는 불러온 줄의 수다.
 *
 * 저절로 받기는 **보이는 줄이 느는 동안만**이다 — 접으면 목록이 짧아져 끝이 늘 화면에 있고, 받은 쪽이 모두 접힌 묶음의 것이면 수천 건을 끝까지
 * 받게 된다. 보이는 줄이 없는 쪽이 `QUIET_PAGES` 번 이어지면 멈추고, "더 보기" 를 누르면 다시 그만큼 받는다.
 */

import { useCallback, useEffect, useRef, useState, type MouseEvent } from 'react'
import Link from '@/app/link'
import { useRouter } from 'next/navigation'
import { ChevronRight } from 'lucide-react'

import type { PageIcon } from '@/lib/block/page-icon'
import { groupInbox } from '@/lib/notification/inbox-groups'
import { accessInboxLine, inboxHref } from '../access-request-messages'
import { assignmentInboxLine, automationInboxLabel, automationInboxLine, inviteInboxLine, moderationInboxLine, reminderInboxLine, repeatPauseInboxLine, suggestionInboxLine, verificationInboxLine } from './inbox-messages'
import { PageIconView } from '../page-icon-view'
import { useFoldedPages } from './use-folded-pages'

export type InboxRow = {
  groupKey: string
  kind: string
  pageId: string
  pageTitle: string
  /** 그 페이지의 아이콘(8c-2) — 없으면 null(기본 글리프). */
  pageIcon: PageIcon | null
  /** 줄의 노드가 데이터베이스인가(RQ-2) — 접근 요청 · 허락 줄이 `/db/…` 로 간다. 옛 응답이면 없다. */
  database?: boolean
  /** 그 줄이 가리키는 코멘트 스레드 — 있으면 링크가 그 스레드로 간다(CL-1). */
  discussionId?: string | null
  notificationIds: string[]
  count: number
  unreadCount: number
  lastAt: string
  preview: string | null
  deleted: boolean
  /** 접근 · 편집 요청(7e-1 · 7e-2)의 지금 상태 — 서버가 요청 행에서 읽어 준다. 다른 알림은 null. */
  access: {
    requesterName: string | null
    status: string
    kind: string
    message: string | null
    /** 게스트 추가 요청(RQ-4)의 들일 이메일 · 요청한 레벨. */
    inviteeEmail?: string | null
    level?: string | null
  } | null
  /** 리마인더(4c-3) — 울린 날짜 속성의 지금 이름. 다른 알림은 null. */
  reminder: { propertyName: string | null } | null
  /** 담당(6h) — 회원님을 넣은 사람 속성의 지금 이름. 다른 알림은 null. */
  assignment: { propertyName: string | null } | null
  /** 알림 보내기(AN-1) — 보낸 방식과 메시지. 다른 알림은 null. */
  automation?: { via: 'automation' | 'button'; message: string; senderName: string | null } | null
  /** 공유 초대(SN-1) — 준 레벨 코드(표시용)와 준 사람의 이름(볼 수 있는 역할일 때만). 다른 알림은 null. */
  invite?: { level: string; actorName: string | null } | null
  /** 제안(SG-4) — 수락됐다는 알림이면 accepted. 다른 알림은 null. */
  suggestion?: { accepted: boolean } | null
  /** 반복 템플릿의 멈춤(RP-3) — 멈춘 템플릿의 지금 이름과 까닭 코드. 줄의 페이지는 표다. 다른 알림은 null. */
  repeatPause?: { templateTitle: string; reason: string } | null
  /** 운영 조치(MN-1) — 내린 까닭 코드(되살림은 null). 다른 알림은 null. */
  moderation?: { reason: string | null } | null
  /** 내가 이 페이지의 알림을 껐는가(NM-2) — 서버가 내 구독 행에서 읽어 준다. */
  muted: boolean
}

const FILTERS: readonly { value: string; label: string }[] = [
  { value: 'all', label: '전체' },
  { value: 'unread', label: '안 읽음' },
  { value: 'read', label: '읽음' },
  { value: 'archived', label: '보관' },
]

const KIND_LABEL: Readonly<Record<string, string>> = {
  comment: '코멘트',
  comment_reply: '답글',
  mention: '멘션',
  page_update: '페이지 변경',
  access_requested: '접근 요청',
  access_granted: '요청 허락',
  guest_requested: '게스트 초대 요청',
  invite: '초대',
  reminder: '리마인더',
  person_property_assigned: '담당',
  automation: '자동화',
  verification_expired: '검증 만료',
  template_repeat_paused: '반복 멈춤',
  page_taken_down: '운영팀',
  page_reinstated: '운영팀',
  suggestion: '제안',
}

const UNTITLED = '제목 없음'

/** 저절로 받은 쪽이 보이는 줄을 더하지 못한 것이 이만큼 이어지면 멈춘다(머리말 — 접힌 묶음). */
const QUIET_PAGES = 3

const when = (iso: string): string => new Date(iso).toLocaleString('ko-KR', { dateStyle: 'short', timeStyle: 'short' })

export function InboxList({
  workspaceId,
  userId,
  initialItems,
  initialNext,
  initialUnread,
}: {
  workspaceId: string
  /** 접힘은 사람 · 워크스페이스마다 기억한다(IG-1). */
  userId: string
  initialItems: InboxRow[]
  /** 다음 쪽의 커서(10n-69) — null 이면 더 없다. */
  initialNext: string | null
  initialUnread: number
}) {
  const [filter, setFilter] = useState('all')
  const [items, setItems] = useState(initialItems)
  const [next, setNext] = useState(initialNext)
  const [loadingMore, setLoadingMore] = useState(false)
  const [unread, setUnread] = useState(initialUnread)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  /** 지금 필터 · 마지막 다시 읽기의 번호 — 늦게 온 답이 지금 목록을 덮지 않게(머리말). */
  const filterRef = useRef(filter)
  const latestLoad = useRef(0)
  /** 알림 끄기 · 켜기가 도는 중인 페이지 — 같은 페이지를 연달아 누르지 않게. */
  const [muting, setMuting] = useState<string | null>(null)
  /** 다음 쪽을 받은 적이 있는가 — 읽음 · 보관 뒤의 다시 읽기가 펼친 만큼을 받게(머리말). */
  const grownRef = useRef(false)
  const moreRef = useRef<HTMLButtonElement>(null)
  const moreBusy = useRef(false)
  const [folded, setFolded] = useFoldedPages(userId, workspaceId)
  /** 보이는 줄을 더하지 못한 쪽이 이어진 수(머리말). */
  const [quietPages, setQuietPages] = useState(0)
  const router = useRouter()

  const url = `/api/workspaces/${workspaceId}/inbox`

  /** 첫 쪽부터 다시 — `extent` 를 주면 그만큼(읽음 · 보관 뒤 — 펼친 만큼). 필터를 바꾸면 첫 쪽만. */
  const load = useCallback(
    async (nextFilter: string, extent?: number) => {
      const ticket = ++latestLoad.current
      if (extent === undefined) grownRef.current = false
      try {
        const res = await fetch(`${url}?filter=${nextFilter}${extent === undefined ? '' : `&limit=${extent}`}`)
        if (ticket !== latestLoad.current) return
        if (!res.ok) {
          setError('인박스를 불러오지 못했습니다.')
          return
        }
        const data = (await res.json()) as { items: InboxRow[]; next: string | null; unread: number }
        if (ticket !== latestLoad.current) return
        setItems(data.items)
        setNext(data.next)
        setUnread(data.unread)
      } catch {
        if (ticket === latestLoad.current) setError('연결에 실패했습니다.')
      }
    },
    [url],
  )

  const mark = useCallback(
    async (target: { ids: string[] } | { pageId: string }, patch: { read?: boolean; archived?: boolean }) => {
      setBusy(true)
      setError(null)
      try {
        const res = await fetch(url, {
          method: 'PATCH',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ ...target, ...patch }),
        })
        if (!res.ok) setError('처리하지 못했습니다.')
        // 사이드바의 배지는 서버가 그린 수다 — 곧바로 맞춘다(이 화면의 목록 상태는 그대로 남는다)
        else router.refresh()
        await load(filterRef.current, grownRef.current ? Math.max(items.length, 1) : undefined)
      } catch {
        setError('연결에 실패했습니다.')
      } finally {
        setBusy(false)
      }
    },
    [load, url, items.length, router],
  )

  /**
   * 이 페이지의 알림을 끄거나 켠다(NM-2 · 정본 §3.8 [보강 NM-2] ②) — 길은 NM-1 의 PUT 그대로. 끄기는 `none`, 켜기는 기본값
   * (`replies_and_mentions`). 되면 같은 페이지의 보이는 항목을 모두 고친다. 볼 수 없게 된 페이지면 404 — 상태를 바꾸지 않고 알린다.
   */
  const setMuted = useCallback(
    async (pageId: string, muted: boolean) => {
      setMuting(pageId)
      setError(null)
      try {
        const res = await fetch(`/api/workspaces/${workspaceId}/pages/${pageId}/subscription`, {
          method: 'PUT',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ level: muted ? 'none' : 'replies_and_mentions' }),
        })
        if (res.status === 404) {
          setError('이 페이지를 볼 수 없습니다.')
          return
        }
        if (!res.ok) {
          setError('알림 설정을 저장하지 못했습니다.')
          return
        }
        setItems((current) => current.map((i) => (i.pageId === pageId ? { ...i, muted } : i)))
      } catch {
        setError('연결에 실패했습니다.')
      } finally {
        setMuting(null)
      }
    },
    [workspaceId],
  )

  /** 다음 쪽 — 다시 읽기 번호를 올리지 않는다: 그 사이에 다시 읽기가 오면 이 답은 옛 목록의 뒤라 버린다(머리말). */
  const loadMore = useCallback(async () => {
    if (next === null || moreBusy.current) return
    moreBusy.current = true
    setLoadingMore(true)
    const ticket = latestLoad.current
    try {
      const res = await fetch(`${url}?filter=${filterRef.current}&after=${encodeURIComponent(next)}`)
      if (ticket !== latestLoad.current) return
      if (!res.ok) {
        setError('알림을 더 불러오지 못했습니다.')
        return
      }
      const data = (await res.json()) as { items: InboxRow[]; next: string | null; unread: number }
      if (ticket !== latestLoad.current) return
      grownRef.current = true
      const grouped = new Set(items.map((i) => i.pageId))
      // 펼친 묶음의 줄이거나 새 묶음의 머리면 화면이 자란다
      const grew = data.items.some((i) => !folded.has(i.pageId) || !grouped.has(i.pageId))
      setQuietPages((count) => (grew ? 0 : count + 1))
      setItems((current) => {
        const seen = new Set(current.map((i) => `${i.groupKey}:${i.pageId}`))
        return [...current, ...data.items.filter((i) => !seen.has(`${i.groupKey}:${i.pageId}`))]
      })
      setNext(data.next)
      setUnread(data.unread)
    } catch {
      if (ticket === latestLoad.current) setError('연결에 실패했습니다.')
    } finally {
      moreBusy.current = false
      setLoadingMore(false)
    }
  }, [next, url, items, folded])

  // 목록 끝이 화면에 들어오면 저절로 — 다음 쪽이 바뀔 때마다 다시 단다(받은 뒤에도 끝이 보이면 곧바로 한 쪽 더)
  useEffect(() => {
    const target = moreRef.current
    if (next === null || target === null || quietPages >= QUIET_PAGES || typeof IntersectionObserver === 'undefined') return
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) void loadMore()
      },
      { rootMargin: '200px 0px' },
    )
    observer.observe(target)
    return () => observer.disconnect()
  }, [next, loadMore, quietPages])

  const allIds = items.flatMap((i) => i.notificationIds)

  /** 접거나 편다 — 접을 때 포커스가 그 목록 안에 있었으면 접기 단추로 옮긴다(숨은 곳에 남지 않게). */
  const toggle = (event: MouseEvent<HTMLButtonElement>, pageId: string, listId: string) => {
    const fold = !folded.has(pageId)
    if (fold && document.getElementById(listId)?.contains(document.activeElement)) event.currentTarget.focus()
    setFolded(pageId, fold)
    if (!fold) setQuietPages(0)
  }

  /** 알림 한 줄. `inGroup` 이면 페이지 제목은 머리가 말하므로 링크 이름에만 남긴다. */
  const renderRow = (item: InboxRow, inGroup: boolean) => {
    const line =
      accessInboxLine(item.kind, item.access) ??
      reminderInboxLine(item.reminder) ??
      assignmentInboxLine(item.assignment) ??
      (item.automation ? automationInboxLine(item.automation) : null) ??
      inviteInboxLine(item.invite ?? null, item.pageTitle) ??
      verificationInboxLine(item.kind) ??
      repeatPauseInboxLine(item.repeatPause ?? null, item.pageTitle) ??
      moderationInboxLine(item.kind, item.moderation ?? null) ??
      suggestionInboxLine(item.suggestion ?? null, item.preview) ??
      (item.deleted ? <span className="text-neutral-400">삭제된 코멘트</span> : (item.preview ?? ''))
    return (
      <li key={`${item.groupKey}:${item.pageId}`} data-testid="inbox-item" data-group={item.groupKey} className="flex flex-col gap-1 rounded-md px-3 py-2 hover:bg-[rgba(33,27,23,0.05)] dark:hover:bg-white/5">
        <Link
          href={inboxHref(workspaceId, item.pageId, item.kind, item.database ?? false, item.discussionId)}
          className="group/line flex items-start justify-between gap-2"
        >
          <span className={inGroup ? 'sr-only' : 'text-sm font-medium'}>
            {!inGroup && <PageIconView icon={item.pageIcon} fallback className="mr-1.5 align-[-0.125em]" />}
            {item.pageTitle || UNTITLED}{' '}
          </span>
          {/* 보일 글이 없으면(페이지 변경) 종류 이름이 왼쪽에 선다 */}
          {line !== '' && (
            <span className="min-w-0 flex-1 break-words text-sm text-[rgb(95,94,89)] underline-offset-4 group-hover/line:underline dark:text-[rgb(188,186,182)]">
              {line}
            </span>
          )}
          <span className="flex-none text-xs text-[rgb(125,122,117)] dark:text-[#ada9a3]">
            {item.automation ? automationInboxLabel(item.automation) : (KIND_LABEL[item.kind] ?? item.kind)}
            {item.count > 1 && ` ${item.count}`}
            {item.unreadCount > 0 && <span className="ml-1 text-neutral-900 dark:text-neutral-100">●</span>}
          </span>
        </Link>

        {/* 요청한 사람이 붙인 글(RQ-1) — 사람이 쓴 글이라 React 의 기본 이스케이프로만 그린다(HTML 로 넣지 않는다). 세 줄에서 자른다 */}
        {(item.kind === 'access_requested' || item.kind === 'guest_requested') && item.access?.message != null && (
          <blockquote
            data-testid="inbox-request-message"
            className="line-clamp-3 whitespace-pre-wrap border-l-2 border-neutral-300 pl-2 text-sm text-neutral-600 dark:border-neutral-700 dark:text-neutral-400"
          >
            {item.access.message}
          </blockquote>
        )}

        <div className="flex items-center gap-2">
          <span className="text-xs text-[rgb(161,158,153)] dark:text-[#7d7a75]">{when(item.lastAt)}</span>
          <button
            type="button"
            data-testid="inbox-read"
            disabled={busy}
            onClick={() => void mark({ ids: item.notificationIds }, { read: item.unreadCount > 0 })}
            className={SMALL_BUTTON}
          >
            {item.unreadCount > 0 ? '읽음' : '안 읽음으로'}
          </button>
          <button
            type="button"
            disabled={busy}
            onClick={() => void mark({ ids: item.notificationIds }, { archived: filter !== 'archived' })}
            className={SMALL_BUTTON}
          >
            {filter === 'archived' ? '보관 해제' : '보관'}
          </button>
        </div>
      </li>
    )
  }

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center justify-between gap-2 whitespace-nowrap">
        <div className="flex gap-1" role="group" aria-label="인박스 필터">
          {FILTERS.map((f) => (
            <button
              key={f.value}
              type="button"
              aria-pressed={filter === f.value}
              onClick={() => {
                filterRef.current = f.value
                setFilter(f.value)
                setQuietPages(0)
                void load(f.value)
              }}
              // 필터 — 데이터베이스의 보기 탭과 같은 모양(디자인-7c · 6d 실측: 28px · 14px · 500 · 고른 것은 따뜻한 회색 5% 바탕 · 둥글기 8px)
              className={`h-7 rounded-lg px-2 text-sm font-medium ${
                filter === f.value
                  ? 'bg-[rgba(33,27,23,0.05)] text-[rgb(44,44,43)] dark:bg-white/5 dark:text-[#f0efed]'
                  : 'text-[rgb(125,122,117)] hover:bg-[rgba(33,27,23,0.05)] dark:text-[#ada9a3] dark:hover:bg-white/5'
              }`}
            >
              {f.label}
            </button>
          ))}
        </div>

        <div className="flex items-center gap-2">
          <span className="text-sm text-neutral-500" aria-label={`안 읽은 알림 ${unread}개`}>
            안 읽음 {unread}
          </span>
          {allIds.length > 0 && (
            <button
              type="button"
              disabled={busy}
              onClick={() => void mark({ ids: allIds }, { read: true })}
              className="rounded border border-neutral-300 px-2 py-1 text-xs disabled:opacity-50 dark:border-neutral-700"
            >
              모두 읽음
            </button>
          )}
        </div>
      </div>

      {error !== null && (
        <p role="alert" className="text-sm text-red-600 dark:text-red-400">
          {error}
        </p>
      )}

      {items.length === 0 ? (
        <p className="text-sm text-neutral-500">알림이 없습니다.</p>
      ) : (
        <ul
          aria-label="알림 목록"
          // 목록 — 상자 대신 줄(마우스를 올리면 따뜻한 회색 5% · 둥글기 6px) · 줄 사이는 옅은 선(디자인-7c)
          className="flex flex-col divide-y divide-[rgb(240,239,237)] dark:divide-[#2c2c2b]"
        >
          {groupInbox(items).map((group) => {
            if (group.kind === 'single') return renderRow(group.row, false)
            const { pageId, rows } = group
            const head = rows[0]!
            const title = head.pageTitle || UNTITLED
            const closed = folded.has(pageId)
            const listId = `inbox-rows-${pageId}`
            const headingId = `inbox-head-${pageId}`
            const unreadRows = rows.reduce((sum, row) => sum + row.unreadCount, 0)
            return (
              <li key={pageId} data-testid="inbox-group" data-page={pageId} className="flex flex-col gap-1 py-2">
                <div className="flex flex-wrap items-center gap-x-2 gap-y-1 px-1">
                  <button
                    type="button"
                    data-testid="inbox-fold"
                    aria-label={`${title}의 알림`}
                    aria-expanded={!closed}
                    aria-controls={listId}
                    onClick={(event) => toggle(event, pageId, listId)}
                    className="flex size-6 flex-none items-center justify-center rounded text-[rgb(125,122,117)] hover:bg-[rgba(33,27,23,0.05)] dark:text-[#ada9a3] dark:hover:bg-white/5"
                  >
                    <ChevronRight aria-hidden className={`size-4 ${closed ? '' : 'rotate-90'}`} />
                  </button>
                  <h3 id={headingId} className="min-w-0 flex-1 truncate text-sm font-medium">
                    <Link href={inboxHref(workspaceId, pageId, 'page_update', head.database ?? false)} className="underline-offset-4 hover:underline">
                      <PageIconView icon={head.pageIcon} fallback className="mr-1.5 align-[-0.125em]" />
                      {title}
                    </Link>
                  </h3>
                  <span data-testid="inbox-group-count" className="flex-none text-xs text-[rgb(125,122,117)] dark:text-[#ada9a3]">
                    {rows.length}건{unreadRows > 0 && ` · 안 읽음 ${unreadRows}`}
                  </span>
                  <div className="flex w-full flex-wrap justify-end gap-1 sm:w-auto">
                    <button type="button" data-testid="inbox-group-read" aria-describedby={headingId} disabled={busy} onClick={() => void mark({ pageId }, { read: true })} className={SMALL_BUTTON}>
                      모두 읽음
                    </button>
                    <button
                      type="button"
                      data-testid="inbox-group-archive"
                      aria-describedby={headingId}
                      disabled={busy}
                      onClick={() => void mark({ pageId }, { archived: filter !== 'archived' })}
                      className={SMALL_BUTTON}
                    >
                      {filter === 'archived' ? '모두 보관 해제' : '모두 보관'}
                    </button>
                    <button
                      type="button"
                      data-testid="inbox-mute"
                      data-muted={head.muted ? 'true' : 'false'}
                      aria-describedby={headingId}
                      disabled={muting === pageId}
                      onClick={() => void setMuted(pageId, !head.muted)}
                      className={SMALL_BUTTON}
                    >
                      {head.muted ? '알림 켜기' : '알림 끄기'}
                    </button>
                  </div>
                </div>
                <ul id={listId} aria-labelledby={headingId} hidden={closed} className="flex flex-col pl-5">
                  {rows.map((row) => renderRow(row, true))}
                </ul>
              </li>
            )
          })}
        </ul>
      )}

      {next !== null && items.length > 0 && (
        <button
          ref={moreRef}
          type="button"
          data-testid="inbox-more"
          disabled={loadingMore}
          aria-busy={loadingMore || undefined}
          onClick={() => {
            setQuietPages(0)
            void loadMore()
          }}
          className="self-center rounded border border-neutral-300 px-3 py-1 text-sm hover:bg-neutral-50 disabled:opacity-50 dark:border-neutral-700 dark:hover:bg-neutral-800"
        >
          {loadingMore ? '불러오는 중…' : '더 보기'}
        </button>
      )}
    </div>
  )
}

const SMALL_BUTTON =
  'rounded border border-neutral-300 px-2 py-0.5 text-xs hover:bg-neutral-50 disabled:opacity-50 dark:border-neutral-700 dark:hover:bg-neutral-800'
