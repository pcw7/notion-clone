'use client'

/**
 * AI 채팅 화면 — 이전 대화 목록 · 대화 · 입력(범위 고르개) (AI-6 · F-10-17 · F-10-22)
 *
 * 정본: 00-canonical-data-model.md §3.10 [보강 AI-1] ⑪
 *
 * 첫 목록 · 연 대화는 서버가 그려서 준다(`page.tsx`). 한 턴은 `POST …/ai/chat` 의 SSE 를 읽는다(`chat-client.ts`) — `session` 사건이 오면 새
 * 대화를 목록 맨 위에 올리고 주소를 `?s=<id>` 로 바꾼다(다시 불러도 그 대화가 열린다). 거부 · 처음부터의 실패면 질문을 입력창에 되돌린다
 * (서버는 아무것도 적지 않았다). 흐르는 동안에는 대화를 바꾸지 않는다.
 *
 * 답은 평문으로 보인다(줄바꿈 유지) — 마크다운을 그리지 않는다(편집기를 이 화면에 싣지 않는다 · 번들).
 *
 * 모델(AI-7 · F-10-26) — 입력 위의 고르개(자동 = 워크스페이스 기본 + 쓸 수 있는 모델)는 대화마다다(서버가 대화에 남긴다). 다시 연 대화의
 * 모델이 회수됐으면 "자동" 으로 바꾸고 알린다. 답 밑에 그 답을 쓴 모델.
 *
 * Q&A(QA-1 · F-10-06 · 정본 [보강 QA-0]) — 범위 고르개: 워크스페이스 전체 · 팀스페이스(내가 멤버인 것 · 요금제가 허락하지 않으면 까닭과 함께
 * 꺼진다) · 페이지(하위 포함) · `@` 페이지(셋까지 — 단추나 입력의 `@`). 검색 창에서 온 `?q=` 는 붙자마자 새 대화의 첫 턴으로 묻는다(주소는
 * 곧 비운다 — 다시 불러도 다시 묻지 않는다). 답마다 인용이 없으면 "근거 없음"(칩은 "찾아본 페이지") · 👍 / 👎(같은 것을 다시 누르면 지운다).
 *
 * QA-2 — 칩과 답 글 안의 `[n]` 이 그 구절의 블록으로 간다(`/{page}#{block}` — 편집기가 그 블록을 골라 보여 준다 · 블록이 없는 옛 답은 페이지).
 * 검색 창에서 온 질문 · 좁힌 범위 · `@` 가 찾은 것이 없으면 서버가 공급자를 부르지 않고 "찾은 페이지가 없습니다" 를 남긴다(`no_sources` —
 * 응답을 쓰지 않았다 · 피드백 · 모델 · 복사가 없다).
 *
 * QA-3(정본 [QA-3]) — 이전 대화 위의 찾기(내 대화의 제목 · 글 · 최근 것부터 20 · 찾은 말을 칠한다) · 고정(행의 "고정" · 머리의 단추 — 고정 칸이
 * 맨 위 · 나중에 고정한 것이 위 · 10개까지) · 답의 "페이지로 저장"(기본은 개인 페이지 · 다른 페이지 아래도 — 되면 그 페이지를 연다).
 *
 * QA-4(정본 [QA-4]) — 범위는 출처 여러 개: 입력 위의 단추(`워크스페이스 전체` · 하나면 그 이름 · 여럿이면 "출처 N개")가 고르기 창을 연다(워크스페이스
 * 전체 · 팀스페이스 켜고 끄기 · 페이지 찾아 넣고 빼기 · 칩 × · 10개까지). 고른 것은 대화에 남는다(대화의 속성 — 이어 묻는 중에 바꿀 수 있고
 * 다음 턴부터다 · 오늘의 범위와 같다). 지금 볼 수 없게 된 출처는 서버가 그 턴에서 빼고 알려 준다 — 한 줄로 말하고 고른 것에서 뺀다(다시 열 때도).
 * 이전 대화 · 찾은 대화의 행에 "출처 N개".
 *
 * FI-1(정본 [보강 FI-0] · F-10-16) — 입력 위의 📎 · 입력 칸에 끌어 놓기로 파일을 붙인다(고르자마자 올린다 — 서버가 그때 한 번 읽는다). 칩은 올리는
 * 중 · 붙음(이름 · 크기) · 읽지 못함(까닭) · ×. 보내면 붙은 것이 그 질문 밑의 칩이 되고 답의 출처 `[n] 📎 이름` 을 누르면 그 구절을 편다(페이지
 * 링크 없음 · 주인만 읽는다). PDF(FI-2)의 출처는 그 구절의 쪽(`p. 3`)을 칩 · 구절 판 · 인용의 제목에 단다.
 *
 * FI-3(정본 [FI-3]) — 그림도 📎 · 끌어 놓기 · **입력 칸에 붙여넣기**(클립보드의 그림)로 붙인다. 붙은 그림의 칩 · 질문 밑의 칩은 썸네일(주인만
 * 받는 주소) · 답의 출처는 `[n] 🖼 이름` 이고 누르면 그 그림을 편다. 그림을 읽는 모델이 없거나 SVG · 움직이는 그림 · 2.5 MB 초과면 칩이 까닭을
 * 보인다(서버가 정한다).
 *
 * FI-4(정본 [FI-4]) — `📎 파일` 은 작은 메뉴다: "내 컴퓨터에서"(파일 입력) · "페이지의 파일"(페이지를 찾아 그 페이지의 파일을 고른다 —
 * `PageFilePicker` · 서버가 볼 수 있는가 · 그 페이지에 있는가를 다시 본다). 붙은 뒤는 올린 파일과 같은 칩이다. 그 페이지를 이제 볼 수 없으면
 * 턴의 `session` 사건이 `droppedFiles` 로 알리고 질문 밑의 칩이 "볼 수 없게 된 파일" 이 된다 · 답의 출처 칩도 그 까닭(보관 기간이 지난 그림도).
 */

import { useRouter } from 'next/navigation'
import { useEffect, useRef, useState, type KeyboardEvent } from 'react'

import Link from '@/app/link'
import { AI_ASK_DISABLED, AI_ASK_UNAVAILABLE, remainingText } from '@/lib/ai/ask-client'
import {
  CHAT_PIN_LIMIT_NOTE,
  attachPageFile,
  chatFailureMessage,
  chatFileUploadMessage,
  chatSavePageMessage,
  chatScopeDroppedNote,
  pastedFileName,
  readChatFilePassage,
  removeChatFile,
  saveChatAnswerPage,
  searchChats,
  sendChatFeedback,
  sendChatPin,
  sourceChipText,
  streamChat,
  uploadChatFile,
  type ChatFailure,
} from '@/lib/ai/chat-client'
import type { AiModelChoices } from '@/lib/ai/model-setting'
import { copyText } from '@/lib/editor/copy-text'
import {
  CHAT_DEFAULT_TITLE,
  CHAT_FILE_ACCEPT,
  CHAT_FILE_UNVIEWABLE,
  CHAT_IMAGE_EXPIRED,
  CHAT_FILES_PER_MESSAGE,
  CHAT_MENTIONS_MAX,
  CHAT_QUESTION_MAX,
  CHAT_SEARCH_LIMIT,
  CHAT_SKILL_TRUNCATED_NOTE,
  chatFilePageLabel,
  chatImageUrl,
  chatScopeBadge,
  chatScopeItems,
  chatScopeOfPicks,
  chatSourceHref,
  citationParts,
  highlightParts,
  isFileSource,
  isChatImageFormat,
  isGrounded,
  normalizeChatSearch,
  splitPinned,
  viewableScopePicks,
  type ChatAttachmentView,
  type ChatFeedback,
  type ChatMessageView,
  type ChatScope,
  type ChatScopePick,
  type ChatSearchHit,
  type ChatSessionSummary,
  type ChatSessionView,
  type ChatSourceView,
  type ResearchProgress,
} from '@/lib/ai/chat-shared'
import {
  researchAdvance,
  researchQueryChips,
  researchStart,
  researchSteps,
  researchSummary,
  RESEARCH_COST_NOTE,
  RESEARCH_LOCKED_NOTE,
  RESEARCH_PLACEHOLDER,
  RESEARCH_TOGGLE_LABEL,
} from '@/lib/ai/research-messages'
import { DraftFileChips, FilePassage, MessageFileChips, type DraftFile, type FilePassageView } from './file-chips'
import { PageFilePicker, type PickedPageFile } from './page-file-picker'
import { PagePicker, type PickedPage } from './page-picker'
import { ScopePicker } from './scope-picker'
import { SkillPicker, type PickedSkill } from './skill-picker'

const BUTTON = 'rounded px-2 py-1 text-sm hover:bg-neutral-100 disabled:opacity-40 dark:hover:bg-neutral-800'
const PRIMARY = 'rounded bg-blue-600 px-3 py-1.5 text-sm text-white hover:bg-blue-700 disabled:opacity-40'
const NOTE = 'text-xs text-neutral-500'
const SMALL = 'rounded px-1.5 py-0.5 text-xs text-neutral-500 hover:bg-neutral-200 dark:hover:bg-neutral-700'

export type ChatEntry = { readonly state: 'ready' | 'disabled' | 'unavailable'; readonly canManage: boolean }
export type ChatInstructionsBadge = { readonly title: string | null; readonly state: 'none' | 'ok' | 'unavailable' }

const composing = (e: KeyboardEvent) => e.nativeEvent.isComposing || e.keyCode === 229
const pending = (id: string) => id.startsWith('pending-')
const CHIP = 'max-w-[16rem] truncate rounded border px-1.5 py-0.5 text-xs'
const SAVE_PRIMARY = 'rounded bg-blue-600 px-2 py-0.5 text-xs text-white hover:bg-blue-700 disabled:opacity-40'

/** 조사의 진행 줄들(RS-2) — 답 글이 오기 전. 질의는 작은 칩(원래 질문은 뺀다). */
function ResearchSteps({ progress }: { progress: ResearchProgress }) {
  const chips = researchQueryChips(progress)
  return (
    <ol data-testid="ai-research-steps" className="flex flex-col gap-1 text-neutral-500">
      {researchSteps(progress).map((s) => (
        <li key={s.key} data-testid="ai-research-step" data-stage={s.key} data-active={s.active ? 'true' : 'false'} className="flex flex-wrap items-center gap-1">
          <span>{s.text}</span>
          {s.key === 'search' &&
            chips.map((q) => (
              <span key={q} data-testid="ai-research-query" className="max-w-[12rem] truncate rounded bg-neutral-100 px-1.5 py-0.5 text-xs dark:bg-neutral-800">
                {q}
              </span>
            ))}
        </li>
      ))}
    </ol>
  )
}

/** 행의 범위 표지(QA-4) — 고른 출처의 수만. 워크스페이스 전체는 없다. */
function ScopeBadge({ scope }: { scope: ChatScope }) {
  const badge = chatScopeBadge(scope)
  if (badge === null) return null
  return (
    <span data-testid="ai-chat-session-scope" className="shrink-0 rounded bg-neutral-100 px-1 text-[10px] leading-4 text-neutral-500 dark:bg-neutral-800 dark:text-neutral-400">
      {badge}
    </span>
  )
}

/** 찾은 말을 칠한 글(QA-3). */
function Highlighted({ text, query }: { text: string; query: string }) {
  return highlightParts(text, query).map((p, i) =>
    p.hit ? (
      <mark key={i} data-testid="ai-chat-search-mark" className="rounded bg-yellow-200 px-0.5 text-inherit dark:bg-yellow-700/60">
        {p.text}
      </mark>
    ) : (
      p.text
    ),
  )
}

export function ChatView({
  workspaceId,
  entry,
  initialSessions,
  opened,
  initialScopePicks,
  initialScopeDropped = 0,
  instructions,
  models,
  initialQuestion = null,
  teamspaces = [],
  teamspaceScopeAllowed = false,
  initialDrafts = [],
}: {
  /** 보내지 않은 파일(FI-1 · 하루 안의 초안) — 다시 불러도 입력창에 남는다. */
  initialDrafts?: readonly ChatAttachmentView[]
  workspaceId: string
  entry: ChatEntry
  initialSessions: ChatSessionSummary[]
  opened: ChatSessionView | null
  /** 처음의 범위(QA-4) — 고른 출처(지금 볼 수 있는 것 · 그 제목). 비면 워크스페이스 전체. */
  initialScopePicks: readonly ChatScopePick[]
  /** 다시 연 대화의 범위 중 지금 볼 수 없어 뺀 수(QA-4 — 한 번 말한다). */
  initialScopeDropped?: number
  instructions: ChatInstructionsBadge
  /** 모델 고르개(AI-7) — 공급자 없음 · AI 를 쓸 수 없으면 null(고르개가 서지 않는다). */
  models: AiModelChoices | null
  /** 검색 창에서 물은 글(QA-1 · `?q=`) — 붙자마자 새 대화의 첫 턴으로 묻는다. */
  initialQuestion?: string | null
  /** 범위 고르개의 팀스페이스(QA-1) — 내가 멤버인 것. */
  teamspaces?: readonly { readonly id: string; readonly name: string }[]
  /** 요금제가 팀스페이스 범위를 허락하는가(QA-1 — 검색의 팀스페이스 필터와 같은 권리 · 표시 전용). */
  teamspaceScopeAllowed?: boolean
}) {
  const allowedModels = models?.allowed ?? []
  /** 대화의 모델 → 고르개의 값 — 지금 쓸 수 없으면 자동(null). */
  const usableModel = (m: string | null | undefined) => (m !== null && m !== undefined && allowedModels.includes(m) ? m : null)
  /** 대화의 모델이 회수됐다는 말 — 다음 턴부터 기본으로(F-10-26). */
  const revokedNotice = (m: string | null | undefined) =>
    models !== null && m !== null && m !== undefined && !allowedModels.includes(m) ? `이 대화의 모델(${m})을 더 쓸 수 없어 자동으로 바꿨습니다.` : null
  const [sessions, setSessions] = useState(initialSessions)
  const [sessionId, setSessionId] = useState<string | null>(opened?.id ?? null)
  const [title, setTitle] = useState<string | null>(opened?.title ?? null)
  const [messages, setMessages] = useState<ChatMessageView[]>(opened === null ? [] : [...opened.messages])
  /** 범위(QA-4) — 고른 출처(고른 차례 · 제목은 고를 때의 것). 보낼 범위는 여기서 짓는다(하나면 옛 꼴 · 없으면 워크스페이스 전체). */
  const [scopePicks, setScopePicks] = useState<readonly ChatScopePick[]>(initialScopePicks)
  const scope = chatScopeOfPicks(scopePicks)
  /** 고른 출처 중 볼 수 없어 뺐다는 말(QA-4 — 한 줄 · 범위를 바꾸면 지운다). */
  const [scopeNotice, setScopeNotice] = useState<string | null>(() => (initialScopeDropped > 0 ? chatScopeDroppedNote(initialScopeDropped, false) : null))
  const [picking, setPicking] = useState(false)
  /** `@` 페이지(QA-1) — 다음 턴에 함께 보낸다(보낸 뒤 비운다). */
  const [mentions, setMentions] = useState<PickedPage[]>([])
  const [mentionPicking, setMentionPicking] = useState(false)
  /** 고른 스킬(SK-3) — 이 질문에만 쓴다(하나 · 보낸 뒤 비운다 — 다음 질문에 쓰려면 다시 고른다). `@` 는 글 · 이것은 지시. */
  const [skill, setSkill] = useState<PickedSkill | null>(null)
  const [skillPicking, setSkillPicking] = useState(false)
  // 검색 창에서 온 글 — AI 를 쓸 수 없으면 입력창에만 남긴다(묻지 않는다)
  const [input, setInput] = useState(() => (initialQuestion !== null && entry.state !== 'ready' ? initialQuestion : ''))
  const [streaming, setStreaming] = useState(false)
  const [model, setModel] = useState<string | null>(() => usableModel(opened?.model))
  const [failure, setFailure] = useState<ChatFailure | null>(null)
  /** 도중에 실패한 답의 말 — 메시지 id 마다. */
  const [failures, setFailures] = useState<Record<string, string>>({})
  const [footnote, setFootnote] = useState<string | null>(null)
  const [renaming, setRenaming] = useState<string | null>(null)
  const [renameText, setRenameText] = useState('')
  const [deleting, setDeleting] = useState<string | null>(null)
  const [notice, setNotice] = useState<string | null>(() => revokedNotice(opened?.model))
  const [copied, setCopied] = useState<string | null>(null)
  /** 대화 찾기(QA-3) — 친 글 · 받은 결과(그 결과의 검색어와 함께 — 다르면 찾는 중). */
  const [searchText, setSearchText] = useState('')
  const [results, setResults] = useState<{ readonly q: string; readonly hits: ChatSearchHit[] | null } | null>(null)
  /** "페이지로 저장"(QA-3) — 펼친 답 · 부모 고르개 · 보내는 중 · 거부의 말. */
  const [saving, setSaving] = useState<string | null>(null)
  const [savePicking, setSavePicking] = useState(false)
  const [saveBusy, setSaveBusy] = useState(false)
  const [saveNote, setSaveNote] = useState<string | null>(null)
  /** 붙인 파일(FI-1) — 입력창의 칩(올리는 중 · 붙음 · 읽지 못함) · 끌어 오는 중 · 펼친 파일 구절. */
  const [drafts, setDrafts] = useState<DraftFile[]>(() =>
    initialDrafts.map((a) => ({ key: a.id, name: a.name, bytes: a.bytes, state: 'ready' as const, attachment: a })),
  )
  const [dragging, setDragging] = useState(false)
  const [passage, setPassage] = useState<FilePassageView | null>(null)
  /** `📎 파일` 의 메뉴 · "페이지의 파일" 고르개(FI-4). */
  const [fileMenu, setFileMenu] = useState(false)
  const [pageFilePicking, setPageFilePicking] = useState(false)
  const fileInputRef = useRef<HTMLInputElement>(null)
  const uploading = drafts.some((d) => d.state === 'uploading')
  // 조사(RS-2) — 한 번 쓰는 모드(보내면 꺼진다 · 저장하지 않는다) · 그림이 붙어 있으면 켤 수 없다(서버가 400 으로 거부한다)
  const [research, setResearch] = useState(false)
  const hasImage = drafts.some((d) => d.state === 'ready' && isChatImageFormat(d.attachment.format))
  const router = useRouter()
  const stopRef = useRef<AbortController | null>(null)
  const rootRef = useRef<HTMLElement>(null)
  const threadRef = useRef<HTMLDivElement>(null)
  const inputRef = useRef<HTMLTextAreaElement>(null)
  /** 검색 창에서 온 글을 한 번만 묻는다(개발 모드의 두 번 도는 효과에도). */
  const askedRef = useRef(false)
  const ready = entry.state === 'ready'

  // 새 글이 오면 맨 아래로
  useEffect(() => {
    const el = threadRef.current
    if (el !== null) el.scrollTop = el.scrollHeight
  }, [messages])

  // 붙었다는 표지(시험이 입력 전에 기다린다) · 화면을 떠나면 흐르던 답을 멈춘다(서버는 stopped 로 적는다)
  useEffect(() => {
    rootRef.current?.setAttribute('data-hydrated', 'true')
    return () => stopRef.current?.abort()
  }, [])

  const syncUrl = (id: string | null) => {
    window.history.replaceState(null, '', id === null ? `/w/${workspaceId}/ai` : `/w/${workspaceId}/ai?s=${id}`)
  }

  const startNew = () => {
    if (streaming) return
    setSessionId(null)
    setTitle(null)
    setMessages([])
    setModel(null)
    setFailures({})
    setFailure(null)
    setFootnote(null)
    setNotice(null)
    setSaving(null)
    syncUrl(null)
    inputRef.current?.focus()
  }

  const openSession = async (id: string) => {
    if (streaming || id === sessionId) return
    setNotice(null)
    try {
      const res = await fetch(`/api/workspaces/${workspaceId}/ai/chat/sessions/${id}`)
      const body = (await res.json().catch(() => null)) as { session?: ChatSessionView } | null
      if (!res.ok || body?.session === undefined) {
        setNotice(res.status === 404 ? '그 대화가 없습니다 — 지워졌습니다.' : '대화를 열지 못했습니다.')
        if (res.status === 404) setSessions((list) => list.filter((s) => s.id !== id))
        return
      }
      const s = body.session
      setSessionId(s.id)
      setTitle(s.title)
      setMessages([...s.messages])
      setModel(usableModel(s.model))
      setNotice(revokedNotice(s.model))
      setFailures({})
      setFailure(null)
      setFootnote(null)
      setSaving(null)
      // 범위(QA-4) — 지금 볼 수 있는 출처만(제목과 함께) · 뺀 것이 있으면 한 번 말한다 · 남은 것이 없으면 워크스페이스 전체
      const restored = viewableScopePicks(s.scopeItems)
      setScopePicks(restored.picks)
      setScopeNotice(restored.dropped > 0 ? chatScopeDroppedNote(restored.dropped, false) : null)
      syncUrl(s.id)
    } catch {
      setNotice('연결에 실패했습니다.')
    }
  }

  /** 한 턴을 보낸다 — `fromSearch` 는 검색 창에서 온 첫 질문(QA-2 — 찾은 것이 없으면 서버가 부르지 않는다). */
  const send = async (raw: string = input, fromSearch = false) => {
    const text = raw.trim()
    if (text === '' || streaming || !ready || uploading) return
    setFailure(null)
    setNotice(null)
    setFootnote(null)
    setScopeNotice(null)
    setPicking(false)
    setPassage(null)
    const stamp = Date.now()
    const userId = `pending-user-${stamp}`
    const answerId = `pending-ai-${stamp}`
    const turnMentions = mentions
    const turnSkill = skill
    // 붙인 파일(FI-1) — 붙은 것만 보낸다(읽지 못한 칩은 보내지 않는다 · 보내면 칩을 비운다)
    const turnDrafts = drafts
    const turnFiles = drafts.flatMap((d) => (d.state === 'ready' ? [d.attachment] : []))
    // 조사(RS-2) — 검색 창에서 온 질문은 보통 대화 · 그림이 붙었으면 켜져 있어도 보통 대화
    const turnResearch = research && !fromSearch && !hasImage
    setResearch(false)
    setMessages((m) => [
      ...m,
      {
        id: userId,
        role: 'user',
        content: text,
        status: null,
        sources: [],
        mentions: turnMentions.map((p) => ({ pageId: p.id, title: p.title, viewable: true })),
        ...(turnSkill === null ? {} : { skill: { pageId: turnSkill.id, title: turnSkill.title, viewable: true } }),
        attachments: turnFiles,
      },
      { id: answerId, role: 'assistant', content: '', status: null, sources: [], feedback: null, ...(turnResearch ? { research: researchStart() } : {}) },
    ])
    setInput('')
    setMentions([])
    setSkill(null)
    setSkillPicking(false)
    setDrafts([])
    setMentionPicking(false)
    setStreaming(true)
    const stop = new AbortController()
    stopRef.current = stop
    let openedTurn = false
    const turnPicks = scopePicks
    const turnScope = scope
    const turnModel = model
    const withMentions = {
      ...(turnMentions.length === 0 ? {} : { mentions: turnMentions.map((p) => p.id) }),
      ...(turnSkill === null ? {} : { skill: turnSkill.id }),
      ...(fromSearch ? { fromSearch: true } : {}),
      ...(turnFiles.length === 0 ? {} : { attachments: turnFiles.map((f) => f.id) }),
      ...(turnResearch ? { mode: 'research' as const } : {}),
    }
    const outcome = await streamChat(
      workspaceId,
      // 모델 — 고르개가 있을 때만 싣는다(null = 자동)
      models === null
        ? { sessionId, message: text, scope: turnScope, ...withMentions }
        : { sessionId, message: text, scope: turnScope, model: turnModel, ...withMentions },
      stop.signal,
      {
        onOpened: (o) => {
          openedTurn = true
          setSessionId(o.sessionId)
          setTitle(o.title)
          // 이 턴에서 뺀 붙인 파일(FI-4 — 출처 페이지를 이제 볼 수 없다 · id 뿐) — 그 칩을 "볼 수 없게 된 파일" 로(이름을 지운다)
          if (o.droppedFiles !== undefined) {
            const goneFiles = new Set(o.droppedFiles)
            const hide = (a: ChatAttachmentView): ChatAttachmentView =>
              goneFiles.has(a.id) ? { ...a, name: '', bytes: 0, chars: 0, unavailable: 'unviewable' } : a
            setMessages((m) => m.map((x) => (x.attachments?.some((a) => goneFiles.has(a.id)) ? { ...x, attachments: x.attachments.map(hide) } : x)))
          }
          // 지금 볼 수 없어 이 턴에서 뺀 출처(QA-4) — 한 줄로 말하고 고른 것에서 뺀다(대화에도 실제로 쓴 범위가 남았다)
          const gone = o.dropped === undefined ? null : new Set([...o.dropped.pageIds, ...o.dropped.teamspaceIds])
          const keptPicks = gone === null ? turnPicks : turnPicks.filter((p) => !gone.has(p.id))
          if (gone !== null) {
            setScopePicks(keptPicks)
            setScopeNotice(chatScopeDroppedNote(turnPicks.length - keptPicks.length, true))
          }
          // 고정한 대화는 고정 칸에 그대로(QA-3) — 최근 칸의 맨 위로 오는 것은 고정하지 않은 대화뿐이다
          setSessions((list) => [
            {
              id: o.sessionId,
              title: o.title,
              scope: gone === null ? turnScope : chatScopeOfPicks(keptPicks),
              updatedAt: new Date().toISOString(),
              model: turnModel,
              pinnedAt: list.find((s) => s.id === o.sessionId)?.pinnedAt ?? null,
            },
            ...list.filter((s) => s.id !== o.sessionId),
          ])
          setMessages((m) => m.map((x) => (x.id === answerId ? { ...x, model: o.model } : x)))
          // 고른 스킬이 길어 앞부분만 썼다(SK-3) — 그 질문의 스킬 칩이 말한다
          if (o.skillTruncated === true) setMessages((m) => m.map((x) => (x.id === userId && x.skill !== undefined ? { ...x, skill: { ...x.skill, truncated: true } } : x)))
          syncUrl(o.sessionId)
        },
        onDelta: (t) => setMessages((m) => m.map((x) => (x.id === answerId ? { ...x, content: x.content + t } : x))),
        onStage: (s) => setMessages((m) => m.map((x) => (x.id === answerId && x.research !== undefined ? { ...x, research: researchAdvance(x.research, s) } : x))),
      },
    )
    stopRef.current = null
    setStreaming(false)
    const settle = (patch: Partial<ChatMessageView>) => setMessages((m) => m.map((x) => (x.id === answerId ? { ...x, ...patch } : x)))
    if (outcome.kind === 'done') {
      const sources: ChatSourceView[] = outcome.sources.map((s) => ({ ...s, viewable: true }))
      settle({ id: outcome.messageId ?? answerId, status: outcome.status, sources, ...(outcome.model === null ? {} : { model: outcome.model }) })
      const left = remainingText(outcome.quota)
      const note = outcome.status === 'no_sources' ? '응답을 쓰지 않았습니다' : outcome.truncated ? '답이 길어 잘렸습니다' : null
      setFootnote([note, left].filter((s) => s !== null).join(' · ') || null)
      return
    }
    if (!openedTurn) {
      // 서버는 아무것도 적지 않았다 — 질문 · `@` 페이지 · 붙인 파일을 입력창에 되돌린다
      setMessages((m) => m.filter((x) => x.id !== userId && x.id !== answerId))
      setInput(text)
      setMentions(turnMentions)
      setSkill(turnSkill)
      setDrafts(turnDrafts)
      setResearch(turnResearch)
      if (outcome.kind === 'failed') setFailure(outcome.failure)
      return
    }
    if (outcome.kind === 'aborted') {
      settle({ status: 'stopped' })
      return
    }
    settle({ status: 'failed' })
    setFailures((f) => ({ ...f, [answerId]: chatFailureMessage(outcome.failure) }))
  }

  const stopNow = () => stopRef.current?.abort()

  // 검색 창에서 온 글(QA-1 · `?q=`) — 붙자마자 한 번, 새 대화의 첫 턴으로 묻는다. 주소를 먼저 비운다(다시 불러도 다시 묻지 않는다 — 대화가
  // 서면 `?s=` 가 된다 · 거부면 질문이 입력창에 남는다)
  useEffect(() => {
    if (initialQuestion === null) return
    // 미뤄 부른다(효과 안에서 바로 상태를 바꾸지 않는다) — 개발 모드의 두 번 도는 효과는 앞의 것을 치우고 askedRef 가 한 번을 지킨다
    const timer = setTimeout(() => {
      if (askedRef.current) return
      askedRef.current = true
      syncUrl(null)
      if (ready) void send(initialQuestion, true)
    }, 0)
    return () => clearTimeout(timer)
    // eslint-disable-next-line react-hooks/exhaustive-deps -- 붙을 때 한 번
  }, [])

  const onInputKey = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key !== 'Enter' || e.shiftKey || composing(e)) return
    e.preventDefault()
    void send()
  }

  const rename = async (id: string) => {
    const next = renameText.trim()
    setRenaming(null)
    if (next === '') return
    const res = await fetch(`/api/workspaces/${workspaceId}/ai/chat/sessions/${id}`, {
      method: 'PATCH',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ title: next }),
    }).catch(() => null)
    const body = (await res?.json().catch(() => null)) as { session?: ChatSessionSummary } | null
    if (!res?.ok || body?.session === undefined) {
      setNotice(res?.status === 400 ? '이름은 1~60자로 쓰세요.' : '이름을 바꾸지 못했습니다.')
      return
    }
    const renamed = body.session
    setSessions((list) => list.map((s) => (s.id === id ? { ...s, title: renamed.title } : s)))
    setResults((r) => (r === null || r.hits === null ? r : { ...r, hits: r.hits.map((h) => (h.id === id ? { ...h, title: renamed.title } : h)) }))
    if (id === sessionId) setTitle(renamed.title)
  }

  const remove = async (id: string) => {
    setDeleting(null)
    const res = await fetch(`/api/workspaces/${workspaceId}/ai/chat/sessions/${id}`, { method: 'DELETE' }).catch(() => null)
    if (!res?.ok && res?.status !== 404) {
      setNotice('대화를 지우지 못했습니다.')
      return
    }
    setSessions((list) => list.filter((s) => s.id !== id))
    setResults((r) => (r === null || r.hits === null ? r : { ...r, hits: r.hits.filter((h) => h.id !== id) }))
    if (id === sessionId) startNew()
  }

  const copy = async (m: ChatMessageView) => {
    if (!(await copyText(m.content))) return setNotice('복사하지 못했습니다.')
    setCopied(m.id)
    setTimeout(() => setCopied((c) => (c === m.id ? null : c)), 1500)
  }

  /** 👍 · 👎(QA-1) — 같은 것을 다시 누르면 지운다 · 먼저 바꾸고 서버가 거부하면 되돌린다. */
  const rate = async (m: ChatMessageView, value: ChatFeedback) => {
    const before = m.feedback ?? null
    const next = before === value ? null : value
    const put = (f: ChatFeedback | null) => setMessages((list) => list.map((x) => (x.id === m.id ? { ...x, feedback: f } : x)))
    put(next)
    const saved = await sendChatFeedback(workspaceId, m.id, next)
    if (saved === undefined) {
      put(before)
      setNotice('피드백을 남기지 못했습니다.')
    }
  }

  /** 고정 · 풀기(QA-3) — 목록에 없는 대화(최근 50 밖)를 고정하면 고정 칸에 들인다. 10개를 넘으면 그 말. */
  const togglePin = async (id: string, pinnedNow: boolean) => {
    const res = await sendChatPin(workspaceId, id, !pinnedNow)
    if (!res.ok) {
      setNotice(res.error === 'pin_limit' ? CHAT_PIN_LIMIT_NOTE : res.error === 'not_found' ? '그 대화가 없습니다 — 지워졌습니다.' : pinnedNow ? '고정을 풀지 못했습니다.' : '고정하지 못했습니다.')
      if (res.error === 'not_found') setSessions((list) => list.filter((s) => s.id !== id))
      return
    }
    setNotice(null)
    const pinnedAt = res.session.pinnedAt
    setSessions((list) => (list.some((s) => s.id === id) ? list.map((s) => (s.id === id ? { ...s, pinnedAt } : s)) : [res.session, ...list]))
    setResults((r) => (r === null || r.hits === null ? r : { ...r, hits: r.hits.map((h) => (h.id === id ? { ...h, pinnedAt } : h)) }))
  }

  // 대화 찾기(QA-3) — 치기를 멈추면(0.2초) 찾는다 · 앞의 요청은 버린다. 빈 검색어면 찾지 않는다(목록이 보인다)
  const searchQuery = normalizeChatSearch(searchText)
  useEffect(() => {
    if (searchQuery === null) return
    const stop = new AbortController()
    const timer = setTimeout(() => {
      void searchChats(workspaceId, searchQuery, stop.signal).then((hits) => {
        if (!stop.signal.aborted) setResults({ q: searchQuery, hits })
      })
    }, 200)
    return () => {
      clearTimeout(timer)
      stop.abort()
    }
  }, [workspaceId, searchQuery])

  const openSave = (id: string) => {
    setSaving((s) => (s === id ? null : id))
    setSavePicking(false)
    setSaveNote(null)
  }

  /** 답을 새 페이지로(QA-3) — 부모 null 은 개인 페이지 최상위. 되면 그 페이지를 연다. */
  const saveAs = async (messageId: string, parentPageId: string | null) => {
    if (saveBusy) return
    setSaveBusy(true)
    setSaveNote(null)
    const res = await saveChatAnswerPage(workspaceId, messageId, parentPageId)
    if (res.ok) {
      router.push(`/w/${workspaceId}/${res.pageId}`)
      return
    }
    setSaveBusy(false)
    setSaveNote(chatSavePageMessage(res.error))
  }

  /** 범위를 바꾼다(QA-4) — 고르기 창에서. 뺐다는 말은 지운다(새로 고른 것이다). */
  const changeScope = (next: ChatScopePick[]) => {
    setScopePicks(next)
    setScopeNotice(null)
  }

  /**
   * 파일을 붙인다(FI-1 · 📎 · 끌어 놓기) — 고르자마자 올린다(서버가 그때 한 번 읽는다). 한 질문에 넷까지(올리는 중 · 붙은 것을 센다 — 넘는 것은
   * 까닭과 함께 칩으로 남는다). 읽지 못하면 칩이 까닭을 보인다(보내지 않는다).
   */
  const addFiles = (list: readonly File[]) => {
    if (!ready || streaming || list.length === 0) return
    let room = CHAT_FILES_PER_MESSAGE - drafts.filter((d) => d.state !== 'failed').length
    const stamp = Date.now()
    const added: DraftFile[] = list.map((file, i): DraftFile => {
      const key = `file-${stamp}-${i}`
      if (room <= 0) return { key, name: file.name, bytes: file.size, state: 'failed', message: `한 질문에 파일은 ${CHAT_FILES_PER_MESSAGE}개까지 붙입니다.` }
      room -= 1
      return { key, name: file.name, bytes: file.size, state: 'uploading' }
    })
    setDrafts((d) => [...d, ...added])
    list.forEach((file, i) => {
      const key = added[i]!.key
      if (added[i]!.state !== 'uploading') return
      void uploadChatFile(workspaceId, file).then((res) => {
        setDrafts((d) =>
          d.map((x) =>
            x.key !== key
              ? x
              : res.ok
                ? { key, name: res.attachment.name, bytes: res.attachment.bytes, state: 'ready', attachment: res.attachment }
                : { key, name: x.name, bytes: x.bytes, state: 'failed', message: chatFileUploadMessage(res.error) },
          ),
        )
      })
    })
  }

  /**
   * 페이지에 있는 파일을 붙인다(FI-4) — 올리기와 같은 칩(올리는 중 → 붙음 · 읽지 못함의 까닭). 한 질문 넷을 함께 센다. 서버가 그 페이지를 지금
   * 볼 수 있는지 · 그 파일이 그 페이지에 있는지 다시 보고 같은 길로 읽는다(같은 파일이 이 대화 · 입력창에 이미 있으면 까닭).
   */
  const addPageFile = ({ pageId, file }: PickedPageFile) => {
    setPageFilePicking(false)
    if (!ready || streaming) return
    const key = `page-file-${Date.now()}`
    if (drafts.filter((d) => d.state !== 'failed').length >= CHAT_FILES_PER_MESSAGE) {
      setDrafts((d) => [...d, { key, name: file.name, bytes: file.bytes, state: 'failed', message: `한 질문에 파일은 ${CHAT_FILES_PER_MESSAGE}개까지 붙입니다.` }])
      return
    }
    setDrafts((d) => [...d, { key, name: file.name, bytes: file.bytes, state: 'uploading' }])
    void attachPageFile(workspaceId, { pageId, fileId: file.fileId }, sessionId).then((res) =>
      setDrafts((d) =>
        d.map((x) =>
          x.key !== key
            ? x
            : res.ok
              ? { key, name: res.attachment.name, bytes: res.attachment.bytes, state: 'ready', attachment: res.attachment }
              : { key, name: x.name, bytes: x.bytes, state: 'failed', message: chatFileUploadMessage(res.error) },
        ),
      ),
    )
    inputRef.current?.focus()
  }

  /** 칩을 뺀다 — 붙은 것은 서버에서도 지운다(실패해도 하루 뒤 지워진다). */
  const removeDraft = (d: DraftFile) => {
    setDrafts((list) => list.filter((x) => x.key !== d.key))
    if (d.state === 'ready') void removeChatFile(workspaceId, d.attachment.id)
  }

  /** 파일 출처의 구절을 편다(FI-1) — 같은 것을 다시 누르면 닫는다. 주인만 읽는다(서버가 다시 본다). 그림의 출처(FI-3)면 그 그림. */
  const openPassage = (
    messageId: string,
    s: { readonly n: number; readonly attachmentId: string; readonly title: string; readonly at: number; readonly page?: number; readonly image?: true },
  ) => {
    const key = `${messageId}:${s.n}`
    if (passage?.key === key) {
      setPassage(null)
      return
    }
    if (s.image === true) {
      // 그림 — 구절이 없다 · 주인만 받는 주소를 그대로(받지 못하면 판이 "지워졌습니다")
      setPassage({ key, n: s.n, title: s.title, state: 'ready', image: chatImageUrl(workspaceId, s.attachmentId) })
      return
    }
    setPassage({ key, n: s.n, title: s.title, ...(s.page === undefined ? {} : { page: s.page }), state: 'loading' })
    void readChatFilePassage(workspaceId, s.attachmentId, s.at).then((got) =>
      setPassage((p) =>
        p?.key !== key
          ? p
          : got === 'gone'
            ? { ...p, state: 'gone' }
            : got === null
              ? { ...p, state: 'failed' }
              : { ...p, state: 'ready', excerpt: got.excerpt, more: got.more },
      ),
    )
  }

  /** `@` 페이지를 더한다(셋까지 · 겹치면 하나). */
  const addMention = (p: PickedPage) => {
    setMentions((list) => (list.some((x) => x.id === p.id) || list.length >= CHAT_MENTIONS_MAX ? list : [...list, p]))
    setMentionPicking(false)
    inputRef.current?.focus()
  }

  /** 입력의 `@`(낱말 머리 · 끝에 친 것)는 `@` 페이지 고르개를 연다 — 그 글자는 지운다. */
  const onInputChange = (value: string) => {
    const typedAt = value.length === input.length + 1 && value.endsWith('@') && (value.length === 1 || /\s/.test(value.at(-2)!))
    if (typedAt && mentions.length < CHAT_MENTIONS_MAX) {
      setInput(value.slice(0, -1))
      setPicking(false)
      setMentionPicking(true)
      return
    }
    setInput(value)
  }

  // 고정 칸 · 최근 칸(QA-3) — 고정한 대화는 최근 칸에 다시 서지 않는다
  const { pinned, recent } = splitPinned(sessions)
  const currentPinned = sessionId !== null && sessions.some((s) => s.id === sessionId && s.pinnedAt !== null)

  /** 이전 대화의 한 줄 — 열기 · 이름 · 고정(QA-3) · 지우기. 고정 칸과 최근 칸이 같이 쓴다. */
  const sessionRow = (s: ChatSessionSummary) => (
    <li key={s.id} data-testid="ai-chat-session" data-session-id={s.id} data-pinned={s.pinnedAt !== null ? 'true' : undefined} className="group flex flex-col">
      {renaming === s.id ? (
        <input
          data-testid="ai-chat-rename-input"
          aria-label="대화 이름"
          autoFocus
          maxLength={60}
          value={renameText}
          onChange={(e) => setRenameText(e.target.value)}
          onKeyDown={(e) => {
            if (composing(e)) return
            if (e.key === 'Enter') void rename(s.id)
            else if (e.key === 'Escape') setRenaming(null)
          }}
          onBlur={() => setRenaming(null)}
          className="rounded border border-neutral-300 bg-white px-2 py-1 text-sm outline-none focus:border-neutral-500 dark:border-neutral-700 dark:bg-neutral-950"
        />
      ) : (
        <div className={`flex items-center rounded ${s.id === sessionId ? 'bg-neutral-100 dark:bg-neutral-800' : ''}`}>
          <button
            type="button"
            data-testid="ai-chat-session-open"
            aria-current={s.id === sessionId ? 'page' : undefined}
            disabled={streaming}
            className="flex min-w-0 flex-1 items-center gap-1 rounded px-2 py-1 text-left text-sm hover:bg-neutral-100 disabled:opacity-60 dark:hover:bg-neutral-800"
            onClick={() => void openSession(s.id)}
          >
            <span className="min-w-0 flex-1 truncate">{s.title}</span>
            <ScopeBadge scope={s.scope} />
          </button>
          <span className="flex shrink-0 opacity-100 md:opacity-0 md:group-focus-within:opacity-100 md:group-hover:opacity-100">
            <button
              type="button"
              data-testid="ai-chat-rename"
              aria-label={`"${s.title}" 이름 바꾸기`}
              title="이름 바꾸기"
              disabled={streaming}
              className={SMALL}
              onClick={() => {
                setRenameText(s.title)
                setRenaming(s.id)
              }}
            >
              이름
            </button>
            <button
              type="button"
              data-testid="ai-chat-pin"
              aria-pressed={s.pinnedAt !== null}
              aria-label={s.pinnedAt !== null ? `"${s.title}" 고정 풀기` : `"${s.title}" 고정`}
              title={s.pinnedAt !== null ? '고정 풀기' : '맨 위에 고정'}
              disabled={streaming}
              className={SMALL}
              onClick={() => void togglePin(s.id, s.pinnedAt !== null)}
            >
              {s.pinnedAt !== null ? '풀기' : '고정'}
            </button>
            <button type="button" data-testid="ai-chat-delete" aria-label={`"${s.title}" 지우기`} title="지우기" disabled={streaming} className={SMALL} onClick={() => setDeleting(s.id)}>
              지우기
            </button>
          </span>
        </div>
      )}
      {deleting === s.id && (
        <div role="alertdialog" aria-label="대화 지우기" className="mt-1 flex items-center gap-1 rounded bg-neutral-50 px-2 py-1 text-xs dark:bg-neutral-900">
          <span className="flex-1">이 대화를 지울까요? 되돌릴 수 없습니다.</span>
          <button type="button" data-testid="ai-chat-delete-confirm" className="rounded px-1.5 py-0.5 text-red-600 hover:bg-red-50 dark:text-red-400 dark:hover:bg-red-950" onClick={() => void remove(s.id)}>
            지우기
          </button>
          <button type="button" className={SMALL} onClick={() => setDeleting(null)}>
            취소
          </button>
        </div>
      )}
    </li>
  )

  return (
    <main ref={rootRef} data-testid="ai-chat" data-session-id={sessionId ?? ''} className="flex h-dvh min-h-0 flex-col text-neutral-800 md:flex-row dark:text-neutral-200">
      {/* 이전 대화 — 그 사람의 것만 · 최근 것부터 */}
      <aside aria-label="이전 대화" className="flex max-h-48 shrink-0 flex-col gap-1 overflow-y-auto border-b border-neutral-200 p-3 md:max-h-none md:w-64 md:border-r md:border-b-0 dark:border-neutral-800">
        <button type="button" data-testid="ai-chat-new" className={`${BUTTON} text-left font-medium max-md:ml-9`} disabled={streaming} onClick={startNew}>
          + 새 대화
        </button>
        {/* 대화 찾기(QA-3) — 내 대화의 제목 · 글에서 · 최근 것부터 */}
        <input
          type="search"
          data-testid="ai-chat-search"
          aria-label="이전 대화 찾기"
          placeholder="대화 찾기…"
          value={searchText}
          maxLength={200}
          onChange={(e) => setSearchText(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Escape' && !composing(e)) setSearchText('')
          }}
          className="mt-1 rounded border border-neutral-300 bg-white px-2 py-1 text-sm text-neutral-800 outline-none focus:border-neutral-500 dark:border-neutral-700 dark:bg-neutral-950 dark:text-neutral-200"
        />
        {searchQuery !== null ? (
          <section data-testid="ai-chat-search-results" aria-label="찾은 대화" aria-busy={results?.q !== searchQuery} className="flex flex-col gap-0.5">
            {results?.q !== searchQuery ? (
              <p className="px-2 py-1 text-xs text-neutral-400">찾는 중…</p>
            ) : results.hits === null ? (
              <p role="alert" className="px-2 py-1 text-xs text-red-600 dark:text-red-400">
                대화를 찾지 못했습니다.
              </p>
            ) : results.hits.length === 0 ? (
              <p data-testid="ai-chat-search-empty" className="px-2 py-1 text-xs text-neutral-400">
                찾은 대화가 없습니다
              </p>
            ) : (
              <ul className="flex flex-col gap-0.5">
                {results.hits.map((h) => (
                  <li key={h.id}>
                    <button
                      type="button"
                      data-testid="ai-chat-search-result"
                      data-session-id={h.id}
                      aria-current={h.id === sessionId ? 'page' : undefined}
                      disabled={streaming}
                      className={`flex w-full min-w-0 flex-col rounded px-2 py-1 text-left hover:bg-neutral-100 disabled:opacity-60 dark:hover:bg-neutral-800 ${h.id === sessionId ? 'bg-neutral-100 dark:bg-neutral-800' : ''}`}
                      onClick={() => void openSession(h.id)}
                    >
                      <span className="flex min-w-0 items-center gap-1">
                        <span className="min-w-0 flex-1 truncate text-sm">
                          {h.pinnedAt !== null && (
                            <span aria-label="고정됨" className="mr-1 text-xs">
                              📌
                            </span>
                          )}
                          <Highlighted text={h.title} query={searchQuery} />
                        </span>
                        <ScopeBadge scope={h.scope} />
                      </span>
                      {h.snippet !== null && (
                        <span data-testid="ai-chat-search-snippet" className="line-clamp-2 break-words text-xs text-neutral-500 dark:text-neutral-400">
                          <Highlighted text={h.snippet} query={searchQuery} />
                        </span>
                      )}
                    </button>
                  </li>
                ))}
              </ul>
            )}
            {results?.q === searchQuery && (results.hits?.length ?? 0) >= CHAT_SEARCH_LIMIT && (
              <p className="px-2 text-xs text-neutral-400">최근 {CHAT_SEARCH_LIMIT}개까지 보입니다 — 낱말을 더 넣어 좁히세요.</p>
            )}
          </section>
        ) : (
          <>
            {pinned.length > 0 && (
              <>
                <h2 className="mt-2 px-2 text-xs font-medium text-neutral-500">고정됨</h2>
                <ul data-testid="ai-chat-pinned" className="flex flex-col gap-0.5">
                  {pinned.map(sessionRow)}
                </ul>
              </>
            )}
            <h2 className="mt-2 px-2 text-xs font-medium text-neutral-500">이전 대화</h2>
            {recent.length === 0 && <p className="px-2 text-xs text-neutral-400">{pinned.length === 0 ? '아직 대화가 없습니다' : '고정하지 않은 대화가 없습니다'}</p>}
            <ul data-testid="ai-chat-sessions" className="flex flex-col gap-0.5">
              {recent.map(sessionRow)}
            </ul>
          </>
        )}
      </aside>

      <section aria-label="AI 대화" className="flex min-h-0 min-w-0 flex-1 flex-col">
        <header className="flex flex-wrap items-center gap-x-3 gap-y-1 border-b border-neutral-200 px-4 py-3 dark:border-neutral-800">
          <h1 data-testid="ai-chat-title" className="min-w-0 flex-1 truncate text-base font-semibold">
            {title ?? CHAT_DEFAULT_TITLE}
          </h1>
          {sessionId !== null && (
            <button
              type="button"
              data-testid="ai-chat-header-pin"
              aria-pressed={currentPinned}
              title={currentPinned ? '고정 풀기' : '이전 대화의 맨 위에 고정'}
              disabled={streaming}
              className={`${SMALL} aria-pressed:bg-amber-100 aria-pressed:text-amber-800 dark:aria-pressed:bg-amber-950 dark:aria-pressed:text-amber-300`}
              onClick={() => void togglePin(sessionId, currentPinned)}
            >
              {currentPinned ? '📌 고정됨' : '고정'}
            </button>
          )}
          <Link
            href={`/w/${workspaceId}/settings?s=workspace.ai`}
            data-testid="ai-chat-instructions"
            data-state={instructions.state}
            className="text-xs text-neutral-500 hover:underline"
          >
            {instructions.state === 'ok'
              ? `내 AI 지시 적용 중 · ${instructions.title?.trim() || '제목 없음'}`
              : instructions.state === 'unavailable'
                ? '내 AI 지시 페이지를 볼 수 없습니다'
                : '내 AI 지시 정하기'}
          </Link>
        </header>

        {!ready && (
          <div data-testid="ai-chat-blocked" role="status" className="mx-4 mt-3 flex flex-wrap items-center gap-2 rounded bg-neutral-50 px-3 py-2 text-sm dark:bg-neutral-900">
            <span className="flex-1">{entry.state === 'disabled' ? AI_ASK_DISABLED : AI_ASK_UNAVAILABLE}</span>
            {entry.state === 'disabled' && entry.canManage && (
              <Link data-testid="ai-chat-settings-link" href={`/w/${workspaceId}/settings?s=workspace.ai`} className="text-blue-600 hover:underline dark:text-blue-400">
                설정 → AI 에서 켜기
              </Link>
            )}
          </div>
        )}

        <div ref={threadRef} data-testid="ai-chat-thread" className="min-h-0 flex-1 overflow-y-auto px-4 py-4">
          {messages.length === 0 && (
            <p className="mx-auto mt-10 max-w-md text-center text-sm text-neutral-500">
              워크스페이스의 페이지에 대해 물어보세요. 답에는 찾은 페이지가 출처로 붙습니다.
            </p>
          )}
          <ol className="mx-auto flex max-w-3xl flex-col gap-4">
            {messages.map((m) => {
              if (m.role === 'user') {
                return (
                  <li key={m.id} data-testid="ai-chat-message" data-role="user" className="flex max-w-[85%] flex-col items-end gap-1 self-end">
                    <div className="whitespace-pre-wrap break-words rounded-lg bg-neutral-100 px-3 py-2 text-sm dark:bg-neutral-800">{m.content}</div>
                    {(m.mentions?.length ?? 0) > 0 && (
                      <div className="flex flex-wrap justify-end gap-1">
                        {m.mentions!.map((p) =>
                          p.viewable ? (
                            <Link key={p.pageId} href={`/w/${workspaceId}/${p.pageId}`} data-testid="ai-chat-message-mention" data-page-id={p.pageId} className={`${CHIP} border-neutral-200 text-neutral-600 hover:bg-neutral-100 dark:border-neutral-700 dark:text-neutral-400 dark:hover:bg-neutral-800`}>
                              @{p.title?.trim() || '제목 없음'}
                            </Link>
                          ) : (
                            <span key={p.pageId} data-testid="ai-chat-message-mention-gone" className={`${CHIP} border-dashed border-neutral-300 text-neutral-400 dark:border-neutral-700`}>
                              @볼 수 없는 페이지
                            </span>
                          ),
                        )}
                      </div>
                    )}
                    {m.skill !== undefined && (
                      <div className="flex flex-wrap justify-end gap-1">
                        {m.skill.viewable ? (
                          <Link href={`/w/${workspaceId}/${m.skill.pageId}`} data-testid="ai-chat-message-skill" data-page-id={m.skill.pageId} className={`${CHIP} border-violet-200 text-violet-700 hover:bg-violet-50 dark:border-violet-800 dark:text-violet-300 dark:hover:bg-violet-950`}>
                            사용한 스킬: {m.skill.title?.trim() || '제목 없음'}
                          </Link>
                        ) : (
                          <span data-testid="ai-chat-message-skill-gone" className={`${CHIP} border-dashed border-neutral-300 text-neutral-400 dark:border-neutral-700`}>
                            사용한 스킬: 볼 수 없는 스킬
                          </span>
                        )}
                        {m.skill.truncated === true && (
                          <span data-testid="ai-chat-message-skill-truncated" className="text-xs text-amber-700 dark:text-amber-400">
                            {CHAT_SKILL_TRUNCATED_NOTE}
                          </span>
                        )}
                      </div>
                    )}
                    {(m.attachments?.length ?? 0) > 0 && <MessageFileChips workspaceId={workspaceId} files={m.attachments!} />}
                  </li>
                )
              }
              // 근거(QA-0 ④) — 다 받은 답(완료 · 멈춤 · 글이 있다)에 인용이 하나도 없으면 "근거 없음" · 칩은 "찾아본 페이지". 빈 결과(QA-2)는
              // 모델의 답이 아니다 — 알림으로만 보인다
              const empty = m.status === 'no_sources'
              const settledAnswer = m.status !== null && m.status !== 'failed' && !empty && m.content !== ''
              const grounded = isGrounded(m.sources)
              return (
                <li key={m.id} data-testid="ai-chat-message" data-role="assistant" data-status={m.status ?? 'streaming'} data-grounded={settledAnswer ? String(grounded) : undefined} className="flex flex-col gap-1.5">
                  {m.research !== undefined && !(m.content === '' && m.status === null) && researchSummary(m.research) !== null && (
                    // 조사가 지나간 길(RS-2) — 접힌 한 줄 · 이 턴이 화면에 있는 동안만(저장하지 않는다)
                    <p data-testid="ai-research-summary" className={NOTE}>
                      {researchSummary(m.research)}
                    </p>
                  )}
                  <div
                    data-testid="ai-chat-answer"
                    aria-busy={m.status === null}
                    role={empty ? 'status' : undefined}
                    className={
                      empty
                        ? 'self-start rounded-md border border-dashed border-neutral-300 px-3 py-2 text-sm text-neutral-600 dark:border-neutral-700 dark:text-neutral-300'
                        : 'whitespace-pre-wrap break-words text-sm leading-relaxed'
                    }
                  >
                    {m.content === '' && m.status === null ? (
                      m.research !== undefined ? (
                        <ResearchSteps progress={m.research} />
                      ) : (
                        <span className="text-neutral-400">AI 가 쓰는 중…</span>
                      )
                    ) : m.status === null || m.sources.length === 0 ? (
                      m.content
                    ) : (
                      // 글 안의 인용(QA-2) — 그 구절의 블록으로 · 지금 볼 수 없는 출처는 글로(링크 없이)
                      citationParts(m.content, m.sources).map((p, i) =>
                        p.kind === 'cite' && p.source.viewable && isFileSource(p.source) ? (
                          // 파일의 인용(FI-1) — 페이지 링크가 없다 · 누르면 그 구절
                          <button
                            key={i}
                            type="button"
                            data-testid="ai-chat-cite"
                            data-n={p.source.n}
                            data-attachment-id={p.source.attachmentId}
                            title={p.source.page === undefined ? p.source.title : `${p.source.title} · ${chatFilePageLabel(p.source.page)}`}
                            className="rounded px-0.5 font-medium text-blue-700 hover:bg-blue-50 hover:underline dark:text-blue-300 dark:hover:bg-blue-950"
                            onClick={() => openPassage(m.id, p.source as { n: number; attachmentId: string; title: string; at: number; page?: number; image?: true })}
                          >
                            {p.text}
                          </button>
                        ) : p.kind === 'cite' && p.source.viewable && !isFileSource(p.source) ? (
                          <Link
                            key={i}
                            href={chatSourceHref(workspaceId, p.source)}
                            data-testid="ai-chat-cite"
                            data-n={p.source.n}
                            title={p.source.title.trim() === '' || p.source.title === '(untitled)' ? '제목 없음' : p.source.title}
                            className="rounded px-0.5 font-medium text-blue-700 hover:bg-blue-50 hover:underline dark:text-blue-300 dark:hover:bg-blue-950"
                          >
                            {p.text}
                          </Link>
                        ) : (
                          p.text
                        ),
                      )
                    )}
                  </div>
                  {(m.sources.length > 0 || (settledAnswer && !grounded)) && (
                    <div className="flex flex-wrap items-center gap-1">
                      {settledAnswer && !grounded && (
                        <span data-testid="ai-chat-ungrounded" title="이 답은 출처를 인용하지 않았습니다 — 페이지에서 직접 확인하세요" className="rounded bg-amber-100 px-1.5 py-0.5 text-xs text-amber-800 dark:bg-amber-950 dark:text-amber-300">
                          근거 없음
                        </span>
                      )}
                      {m.sources.length > 0 && <span className={NOTE}>{grounded || !settledAnswer ? '출처' : '찾아본 페이지'}</span>}
                      {m.sources.map((s) =>
                        isFileSource(s) ? (
                          // 파일의 출처(FI-1) — 칩을 누르면 그 구절(지운 파일이면 링크 없이)
                          s.viewable ? (
                            <button
                              key={s.n}
                              type="button"
                              data-testid="ai-chat-file-source"
                              data-attachment-id={s.attachmentId}
                              data-cited={s.cited ? 'true' : 'false'}
                              aria-expanded={passage?.key === `${m.id}:${s.n}`}
                              data-page={s.page}
                              data-image={s.image === true ? 'true' : undefined}
                              title={s.page === undefined ? s.title : `${s.title} · ${chatFilePageLabel(s.page)}`}
                              className={`${CHIP} inline-flex min-w-0 max-w-full items-center gap-1 hover:bg-neutral-100 dark:hover:bg-neutral-800 ${s.cited ? 'border-blue-300 text-blue-700 dark:border-blue-700 dark:text-blue-300' : 'border-neutral-200 text-neutral-600 dark:border-neutral-700 dark:text-neutral-400'}`}
                              onClick={() => openPassage(m.id, s)}
                            >
                              <span className="min-w-0 truncate">
                                [{s.n}] {s.image === true ? '🖼' : '📎'} {s.title}
                              </span>
                              {s.page !== undefined && (
                                // PDF 의 쪽(FI-2) — 구절이 시작하는 쪽 · 이름이 길어도 잘리지 않는다
                                <span data-testid="ai-chat-file-source-page" className="shrink-0 opacity-80">
                                  · {chatFilePageLabel(s.page)}
                                </span>
                              )}
                            </button>
                          ) : (
                            <span
                              key={s.n}
                              data-testid="ai-chat-source-gone"
                              data-gone={s.gone}
                              className="min-w-0 max-w-full truncate rounded border border-dashed border-neutral-300 px-1.5 py-0.5 text-xs text-neutral-400 dark:border-neutral-700"
                            >
                              [{s.n}] {s.gone === 'unviewable' ? CHAT_FILE_UNVIEWABLE : s.gone === 'expired' ? `🖼 ${s.title} · ${CHAT_IMAGE_EXPIRED}` : '지운 파일'}
                            </span>
                          )
                        ) : s.viewable ? (
                          <Link
                            key={s.n}
                            href={chatSourceHref(workspaceId, s)}
                            data-testid="ai-chat-source"
                            data-block-id={s.blockId}
                            data-page-id={s.pageId}
                            data-cited={s.cited ? 'true' : 'false'}
                            className={`${CHIP} hover:bg-neutral-100 dark:hover:bg-neutral-800 ${s.cited ? 'border-blue-300 text-blue-700 dark:border-blue-700 dark:text-blue-300' : 'border-neutral-200 text-neutral-600 dark:border-neutral-700 dark:text-neutral-400'}`}
                          >
                            {sourceChipText(s)}
                          </Link>
                        ) : (
                          <span key={s.n} data-testid="ai-chat-source-gone" className="rounded border border-dashed border-neutral-300 px-1.5 py-0.5 text-xs text-neutral-400 dark:border-neutral-700">
                            [{s.n}] 볼 수 없는 페이지
                          </span>
                        ),
                      )}
                    </div>
                  )}
                  {passage !== null && passage.key.startsWith(`${m.id}:`) && <FilePassage view={passage} onClose={() => setPassage(null)} />}
                  {m.status !== null && (
                    <div className="flex flex-wrap items-center gap-2">
                      {typeof m.model === 'string' && !empty && (
                        <span data-testid="ai-chat-model-used" className={`${NOTE} max-w-[14rem] truncate`} title="이 답을 쓴 모델">
                          {m.model}
                        </span>
                      )}
                      {m.status === 'stopped' && <span className={NOTE}>멈췄습니다</span>}
                      {m.status === 'failed' && (
                        <span data-testid="ai-chat-failed" role="alert" className="text-xs text-red-600 dark:text-red-400">
                          {failures[m.id] ?? 'AI 가 답하지 못했습니다.'}
                        </span>
                      )}
                      {m.content !== '' && !empty && (
                        <button type="button" data-testid="ai-chat-copy" className={SMALL} title="답의 글(마크다운)을 복사합니다" onClick={() => void copy(m)}>
                          {copied === m.id ? '복사했습니다' : '복사'}
                        </button>
                      )}
                      {/* 페이지로 저장(QA-3) — 저장된 답에만(흐르는 중 · 빈 결과의 알림은 아니다) */}
                      {m.content !== '' && !empty && !pending(m.id) && (
                        <button
                          type="button"
                          data-testid="ai-chat-save-page"
                          aria-expanded={saving === m.id}
                          disabled={streaming}
                          className={SMALL}
                          onClick={() => openSave(m.id)}
                        >
                          페이지로 저장
                        </button>
                      )}
                      {/* 👍 · 👎(QA-0 ⑥) — 저장된 답에만 · 같은 것을 다시 누르면 지운다 */}
                      {settledAnswer && !pending(m.id) && (
                        <span role="group" aria-label="이 답의 피드백" className="flex items-center gap-0.5">
                          {(['up', 'down'] as const).map((value) => (
                            <button
                              key={value}
                              type="button"
                              data-testid={`ai-chat-feedback-${value}`}
                              aria-pressed={m.feedback === value}
                              aria-label={value === 'up' ? '좋은 답' : '아쉬운 답'}
                              title={value === 'up' ? '좋은 답' : '아쉬운 답'}
                              className={`${SMALL} aria-pressed:bg-blue-100 aria-pressed:text-blue-700 dark:aria-pressed:bg-blue-950 dark:aria-pressed:text-blue-300`}
                              onClick={() => void rate(m, value)}
                            >
                              <span aria-hidden="true">{value === 'up' ? '👍' : '👎'}</span>
                            </button>
                          ))}
                        </span>
                      )}
                    </div>
                  )}
                  {saving === m.id && (
                    <div
                      data-testid="ai-chat-save-panel"
                      role="group"
                      aria-label="페이지로 저장"
                      className="flex max-w-full flex-col gap-1.5 self-start rounded-md border border-neutral-200 bg-neutral-50 p-2 text-xs text-neutral-700 dark:border-neutral-700 dark:bg-neutral-900 dark:text-neutral-300"
                    >
                      <span>새 페이지로 저장합니다 — 기본은 나만 보는 개인 페이지입니다.</span>
                      <div className="flex flex-wrap items-center gap-1">
                        <button type="button" data-testid="ai-chat-save-private" className={SAVE_PRIMARY} disabled={saveBusy} onClick={() => void saveAs(m.id, null)}>
                          개인 페이지로
                        </button>
                        <button
                          type="button"
                          data-testid="ai-chat-save-under"
                          aria-expanded={savePicking}
                          disabled={saveBusy}
                          className={SMALL}
                          onClick={() => setSavePicking((p) => !p)}
                        >
                          다른 페이지 아래에…
                        </button>
                        <button type="button" data-testid="ai-chat-save-cancel" className={SMALL} disabled={saveBusy} onClick={() => setSaving(null)}>
                          취소
                        </button>
                        {saveBusy && <span className={NOTE}>저장하는 중…</span>}
                      </div>
                      {savePicking && !saveBusy && (
                        <PagePicker workspaceId={workspaceId} testId="ai-chat-save-picker" onPick={(p) => void saveAs(m.id, p.id)} onCancel={() => setSavePicking(false)} />
                      )}
                      {saveNote !== null && (
                        <p data-testid="ai-chat-save-error" role="alert" className="text-red-600 dark:text-red-400">
                          {saveNote}
                        </p>
                      )}
                    </div>
                  )}
                </li>
              )
            })}
          </ol>
        </div>

        {/* 입력 — 범위(출처 여러 개 — QA-4: 워크스페이스 전체 · 팀스페이스 · 페이지(하위 포함)) · `@` 페이지(QA-1) · 파일(FI-1 — 📎 · 끌어 놓기) ·
            질문 · 보내기 / 멈추기 */}
        <div
          data-testid="ai-chat-dropzone"
          data-dragging={dragging ? 'true' : undefined}
          className={`border-t px-4 py-3 ${dragging ? 'border-blue-400 bg-blue-50 dark:border-blue-600 dark:bg-blue-950/40' : 'border-neutral-200 dark:border-neutral-800'}`}
          onDragOver={(e) => {
            if (!ready || streaming || !e.dataTransfer.types.includes('Files')) return
            e.preventDefault()
            e.dataTransfer.dropEffect = 'copy'
            setDragging(true)
          }}
          onDragLeave={(e) => {
            if (e.currentTarget.contains(e.relatedTarget as Node | null)) return
            setDragging(false)
          }}
          onDrop={(e) => {
            if (!e.dataTransfer.types.includes('Files')) return
            e.preventDefault()
            setDragging(false)
            addFiles([...e.dataTransfer.files])
          }}
        >
          <div className="mx-auto flex max-w-3xl flex-col gap-2">
            <div className="flex flex-wrap items-center gap-1 text-xs">
              <span className="text-neutral-500">범위</span>
              <button
                type="button"
                data-testid="ai-chat-scope"
                data-kind={scope.kind}
                data-count={scopePicks.length}
                data-page-ids={chatScopeItems(scope).pageIds.join(',')}
                data-teamspace-ids={chatScopeItems(scope).teamspaceIds.join(',')}
                aria-haspopup="dialog"
                aria-expanded={picking}
                disabled={streaming}
                title={scopePicks.length === 0 ? '워크스페이스 전체에서 찾습니다 — 눌러 출처를 고릅니다' : scopePicks.map((p) => p.title.trim() || '제목 없음').join(' · ')}
                className={`flex min-w-0 max-w-[16rem] items-center gap-1 rounded px-2 py-0.5 ${scopePicks.length > 0 || picking ? 'bg-neutral-200 dark:bg-neutral-700' : 'hover:bg-neutral-100 dark:hover:bg-neutral-800'}`}
                onClick={() => {
                  setMentionPicking(false)
                  setPicking((p) => !p)
                }}
              >
                {scopePicks.length === 0 ? (
                  '워크스페이스 전체'
                ) : scopePicks.length === 1 ? (
                  <span data-testid="ai-chat-scope-title" className="truncate">
                    {scopePicks[0]!.title.trim() || '제목 없음'}
                  </span>
                ) : (
                  <span data-testid="ai-chat-scope-count">출처 {scopePicks.length}개</span>
                )}
                <span aria-hidden className="shrink-0 text-neutral-400">
                  ▾
                </span>
              </button>
              <button
                type="button"
                data-testid="ai-chat-mention-add"
                aria-expanded={mentionPicking}
                disabled={streaming || mentions.length >= CHAT_MENTIONS_MAX}
                title={`이번 질문에 페이지를 더합니다(${CHAT_MENTIONS_MAX}개까지)`}
                className="rounded px-2 py-0.5 hover:bg-neutral-100 disabled:opacity-40 dark:hover:bg-neutral-800"
                onClick={() => {
                  setPicking(false)
                  setSkillPicking(false)
                  setMentionPicking((p) => !p)
                }}
              >
                @ 페이지
              </button>
              <button
                type="button"
                data-testid="ai-chat-skill-add"
                aria-expanded={skillPicking}
                disabled={streaming || !ready}
                title="이번 질문에 스킬(반복 작업의 지시문 페이지)을 씁니다 — 하나만 · 이 질문에만"
                className={`rounded px-2 py-0.5 hover:bg-neutral-100 disabled:opacity-40 dark:hover:bg-neutral-800 ${skillPicking || skill !== null ? 'bg-neutral-200 dark:bg-neutral-700' : ''}`}
                onClick={() => {
                  setPicking(false)
                  setMentionPicking(false)
                  setSkillPicking((p) => !p)
                }}
              >
                스킬
              </button>
              <span className="relative">
                <button
                  type="button"
                  data-testid="ai-chat-file-add"
                  aria-haspopup="menu"
                  aria-expanded={fileMenu}
                  disabled={streaming || !ready}
                  title={`파일을 붙입니다 — 내 컴퓨터 또는 페이지에 있는 파일 · TXT · MD · CSV · TSV · JSON · DOCX · PPTX · XLSX · PDF · 그림(PNG · JPEG · GIF · WebP) · 한 질문에 ${CHAT_FILES_PER_MESSAGE}개까지 · 끌어다 놓거나 붙여 넣어도 됩니다`}
                  className={`rounded px-2 py-0.5 hover:bg-neutral-100 disabled:opacity-40 dark:hover:bg-neutral-800 ${fileMenu ? 'bg-neutral-200 dark:bg-neutral-700' : ''}`}
                  onClick={() => setFileMenu((v) => !v)}
                >
                  <span aria-hidden>📎</span> 파일
                </button>
                {fileMenu && (
                  // 붙이는 곳 둘(FI-4) — 내 컴퓨터(파일 입력) · 페이지의 파일(고르개). 단추의 오른쪽 끝에 맞춰 왼쪽으로 편다(단추가 줄 끝
                  // 쪽이라 왼쪽 기준이면 폰 폭에서 화면 밖으로 넘친다)
                  <span role="menu" data-testid="ai-chat-file-menu" className="popover-surface absolute right-0 top-full z-20 mt-1 flex w-40 flex-col p-1">
                    <button
                      type="button"
                      role="menuitem"
                      data-testid="ai-chat-file-from-computer"
                      className="rounded px-2 py-1 text-left hover:bg-neutral-100 dark:hover:bg-neutral-800"
                      onClick={() => {
                        setFileMenu(false)
                        fileInputRef.current?.click()
                      }}
                    >
                      내 컴퓨터에서
                    </button>
                    <button
                      type="button"
                      role="menuitem"
                      data-testid="ai-chat-file-from-page"
                      className="rounded px-2 py-1 text-left hover:bg-neutral-100 dark:hover:bg-neutral-800"
                      onClick={() => {
                        setFileMenu(false)
                        setPicking(false)
                        setMentionPicking(false)
                        setPageFilePicking(true)
                      }}
                    >
                      페이지의 파일
                    </button>
                  </span>
                )}
              </span>
              <input
                ref={fileInputRef}
                type="file"
                multiple
                accept={CHAT_FILE_ACCEPT}
                data-testid="ai-chat-file-input"
                aria-label="붙일 파일 고르기"
                className="hidden"
                onChange={(e) => {
                  addFiles([...(e.target.files ?? [])])
                  e.target.value = ''
                }}
              />
              {ready && (
                // 조사(RS-2) — 앞 칸(범위 · @ 페이지 · 스킬 · 파일)의 자리를 밀지 않게 끝에 둔다
                <button
                  type="button"
                  data-testid="ai-chat-research"
                  aria-pressed={research && !hasImage}
                  disabled={streaming || hasImage}
                  title={hasImage ? RESEARCH_LOCKED_NOTE : '켜면 다음 질문을 여러 질의로 나눠 찾아 보고서로 씁니다'}
                  className={`rounded px-2 py-0.5 disabled:opacity-40 ${research && !hasImage ? 'bg-blue-100 text-blue-800 dark:bg-blue-900 dark:text-blue-100' : 'hover:bg-neutral-100 dark:hover:bg-neutral-800'}`}
                  onClick={() => setResearch((r) => !r)}
                >
                  {RESEARCH_TOGGLE_LABEL}
                </button>
              )}
              {models !== null && (
                <label className="ml-auto flex min-w-0 items-center gap-1">
                  <span className="shrink-0 text-neutral-500">모델</span>
                  <select
                    data-testid="ai-chat-model"
                    aria-label="이 대화의 모델"
                    value={model ?? ''}
                    disabled={streaming || !ready}
                    onChange={(e) => {
                      setModel(e.target.value === '' ? null : e.target.value)
                      setNotice(null)
                    }}
                    className="min-w-0 max-w-[14rem] rounded border border-neutral-300 bg-white px-1.5 py-0.5 text-xs dark:border-neutral-700 dark:bg-neutral-950"
                  >
                    <option value="">자동 ({models.defaultModel})</option>
                    {allowedModels.map((m) => (
                      <option key={m} value={m}>
                        {m}
                      </option>
                    ))}
                  </select>
                </label>
              )}
            </div>
            {picking && (
              <ScopePicker
                workspaceId={workspaceId}
                picks={scopePicks}
                onChange={changeScope}
                onClose={() => {
                  setPicking(false)
                  inputRef.current?.focus()
                }}
                teamspaces={teamspaces}
                teamspaceAllowed={teamspaceScopeAllowed}
              />
            )}
            {scopeNotice !== null && (
              <p data-testid="ai-chat-scope-notice" role="status" className="text-xs text-amber-700 dark:text-amber-400">
                {scopeNotice}
              </p>
            )}
            {mentionPicking && (
              <PagePicker workspaceId={workspaceId} testId="ai-chat-mention-picker" onPick={addMention} onCancel={() => setMentionPicking(false)} />
            )}
            {skillPicking && (
              <SkillPicker
                workspaceId={workspaceId}
                onPick={(s) => {
                  setSkill(s)
                  setSkillPicking(false)
                  inputRef.current?.focus()
                }}
                onCancel={() => {
                  setSkillPicking(false)
                  inputRef.current?.focus()
                }}
              />
            )}
            {skill !== null && (
              <div data-testid="ai-chat-skill-chips" className="flex flex-wrap items-center gap-1">
                <span data-testid="ai-chat-skill" data-page-id={skill.id} className={`${CHIP} inline-flex items-center gap-1 border-violet-300 text-violet-700 dark:border-violet-700 dark:text-violet-300`}>
                  <span className="truncate">스킬: {skill.title.trim() || '제목 없음'}</span>
                  <button
                    type="button"
                    data-testid="ai-chat-skill-remove"
                    aria-label={`스킬 ${skill.title.trim() || '제목 없음'} 빼기`}
                    disabled={streaming}
                    className="shrink-0 text-neutral-400 hover:text-neutral-700 dark:hover:text-neutral-200"
                    onClick={() => setSkill(null)}
                  >
                    ×
                  </button>
                </span>
              </div>
            )}
            {pageFilePicking && (
              <PageFilePicker
                workspaceId={workspaceId}
                onPick={addPageFile}
                onCancel={() => {
                  setPageFilePicking(false)
                  inputRef.current?.focus()
                }}
              />
            )}
            {mentions.length > 0 && (
              <div data-testid="ai-chat-mentions" className="flex flex-wrap items-center gap-1">
                {mentions.map((p) => (
                  <span key={p.id} data-testid="ai-chat-mention" data-page-id={p.id} className={`${CHIP} inline-flex items-center gap-1 border-neutral-300 text-neutral-700 dark:border-neutral-600 dark:text-neutral-300`}>
                    <span className="truncate">@{p.title.trim() || '제목 없음'}</span>
                    <button
                      type="button"
                      data-testid="ai-chat-mention-remove"
                      aria-label={`@${p.title.trim() || '제목 없음'} 빼기`}
                      disabled={streaming}
                      className="shrink-0 text-neutral-400 hover:text-neutral-700 dark:hover:text-neutral-200"
                      onClick={() => setMentions((list) => list.filter((x) => x.id !== p.id))}
                    >
                      ×
                    </button>
                  </span>
                ))}
              </div>
            )}
            <DraftFileChips workspaceId={workspaceId} drafts={drafts} disabled={streaming} onRemove={removeDraft} />
            {ready && (hasImage || research) && (
              <p data-testid="ai-chat-research-note" data-locked={hasImage ? 'true' : 'false'} className={NOTE}>
                {hasImage ? RESEARCH_LOCKED_NOTE : RESEARCH_COST_NOTE}
              </p>
            )}
            {failure !== null && (
              <p data-testid="ai-chat-error" role="alert" className="text-sm text-red-600 dark:text-red-400">
                {chatFailureMessage(failure)}
              </p>
            )}
            {notice !== null && (
              <p data-testid="ai-chat-notice" role="status" className="text-xs text-red-600 dark:text-red-400">
                {notice}
              </p>
            )}
            <div className="flex items-end gap-2">
              <textarea
                ref={inputRef}
                data-testid="ai-chat-input"
                aria-label="AI 에게 물을 것"
                placeholder={ready ? (research && !hasImage ? RESEARCH_PLACEHOLDER : 'AI 에게 무엇이든 물어보세요… (@ 페이지 더하기 · Shift+Enter 줄바꿈)') : 'AI 를 쓸 수 없습니다'}
                rows={2}
                maxLength={CHAT_QUESTION_MAX}
                disabled={!ready}
                value={input}
                onChange={(e) => onInputChange(e.target.value)}
                onKeyDown={onInputKey}
                onPaste={(e) => {
                  // 붙여 넣은 파일(FI-3 — 클립보드의 그림 · 탐색기에서 복사한 파일)은 올린다 · 글만 있으면 여느 붙여넣기
                  const pasted = [...e.clipboardData.files]
                  if (pasted.length === 0) return
                  e.preventDefault()
                  const at = new Date()
                  addFiles(pasted.map((f, i) => new File([f], pastedFileName(f.name, f.type, at, i), { type: f.type })))
                }}
                className="min-h-[2.75rem] min-w-0 flex-1 resize-y rounded border border-neutral-300 bg-white px-2 py-1.5 text-sm text-neutral-800 outline-none focus:border-neutral-500 disabled:opacity-60 dark:border-neutral-700 dark:bg-neutral-950 dark:text-neutral-200"
              />
              {streaming ? (
                <button type="button" data-testid="ai-chat-stop" className={BUTTON} onClick={stopNow}>
                  멈추기
                </button>
              ) : (
                <button
                  type="button"
                  data-testid="ai-chat-send"
                  className={PRIMARY}
                  disabled={!ready || input.trim() === '' || uploading}
                  title={uploading ? '파일을 올리는 중입니다' : undefined}
                  onClick={() => void send()}
                >
                  보내기
                </button>
              )}
            </div>
            {footnote !== null && (
              <p data-testid="ai-chat-remaining" className={NOTE}>
                {footnote}
              </p>
            )}
          </div>
        </div>
      </section>
    </main>
  )
}
