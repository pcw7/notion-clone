/**
 * AI 채팅 화면 — `/w/{workspaceId}/ai` (AI-6 · F-10-17 · F-10-22)
 *
 * 정본: 00-canonical-data-model.md §3.10 [보강 AI-1] ⑪ · [보강 QA-0] ② ⑤ — **따로인 화면**이다(페이지 화면의 첫 JS 에 들지 않는다). 사이드바의
 * "AI" · Ctrl/Cmd+Shift+J · 페이지 "···" 의 "AI 와 이 페이지 대화"(`?page=<id>` — 범위를 그 페이지로) · 검색 창의 "AI 에게 묻기"(`?q=<글>` — 새
 * 대화의 첫 턴으로 곧 묻는다 · QA-1) 가 여기로 온다. `?s=<id>` 는 연 대화.
 *
 * 첫 목록 · 연 대화 · 범위 페이지의 제목 · 내 AI 지시의 상태 · 모델 고르개(AI-7) · 범위 고르개의 팀스페이스(내가 멤버인 것 · 요금제가 허락하는가 —
 * QA-1)는 서버가 읽어서 준다(모두 그 사람의 것 · 볼 수 있는 것만). 게스트는 AI 를 쓰지 않으므로 까닭만 보인다. 꺼짐 · 공급자 없음이면 지난 대화는
 * 읽을 수 있고 입력은 닫힌다(소유자에게는 설정 → AI 링크).
 *
 * 진입 게이트가 레이아웃과 여기 양쪽에서 돈다(레이아웃 머리말의 규칙).
 */

import type { Metadata } from 'next'

import { AI_ASK_FORBIDDEN } from '@/lib/ai/ask-client'
import { listChatFiles } from '@/lib/ai/chat-files'
import { aiInstructionsViewFor, chatScopePageOf, getChatSession, listChatSessions } from '@/lib/ai/chat-store'
import { viewableScopePicks, type ChatScopePick } from '@/lib/ai/chat-shared'
import { readAiConfig } from '@/lib/ai/config'
import { aiModelChoicesFor } from '@/lib/ai/model-setting'
import { aiEntryFor } from '@/lib/ai/usage'
import { requirePageSession } from '@/lib/auth/page-session'
import { entitlement } from '@/lib/billing/entitlement'
import { SCREEN_TITLES } from '@/lib/nav/screen-title'
import { listMyTeamspaces } from '@/lib/workspace/teamspace'
import { ChatView } from './chat-view'

export const metadata: Metadata = { title: SCREEN_TITLES.ai }

const one = (v: string | string[] | undefined): string | null => (typeof v === 'string' && v !== '' ? v : null)

export default async function AiChatPage({ params, searchParams }: PageProps<'/w/[workspaceId]/ai'>) {
  const { workspaceId } = await params
  const query = await searchParams
  const ctx = await requirePageSession(workspaceId)
  const config = readAiConfig()
  const entry = await aiEntryFor(ctx, config)

  if (entry.state === 'forbidden') {
    return (
      <main data-testid="ai-chat-forbidden" className="mx-auto flex min-h-screen max-w-xl flex-col gap-3 px-6 py-12">
        <h1 className="text-2xl font-semibold">AI</h1>
        <p className="text-sm text-neutral-600 dark:text-neutral-400">{AI_ASK_FORBIDDEN}</p>
      </main>
    )
  }

  const sessionParam = one(query.s)
  const pageParam = one(query.page)
  // 검색 창에서 물은 글(QA-1) — 대화를 열지 않았을 때만 새 대화의 첫 턴으로(질문의 상한은 서버가 다시 본다)
  const askParam = sessionParam === null ? one(query.q)?.trim() || null : null
  const [sessions, opened, scopePage, instructions, models, teamspaces, teamspaceScopeAllowed, drafts] = await Promise.all([
    listChatSessions(ctx),
    sessionParam === null ? null : getChatSession(ctx, sessionParam),
    pageParam === null ? null : chatScopePageOf(ctx, pageParam),
    // 여기의 표지는 제목뿐 — 글자 수(본문 읽기)는 설정 · 페이지 메뉴만 센다
    aiInstructionsViewFor(ctx, { countChars: false }),
    // 모델 고르개(AI-7) — 자동(워크스페이스 기본) + 쓸 수 있는 모델. 판정은 한 턴의 게이트가 다시 한다
    aiModelChoicesFor(ctx, config),
    // 범위 고르개의 팀스페이스(QA-1) — 내가 멤버인 것 · 검색의 팀스페이스 필터와 같은 권리(표시 전용 — 한 턴이 다시 본다)
    listMyTeamspaces(ctx),
    entitlement(ctx.workspaceId, 'search.teamspace_filter'),
    // 보내지 않은 파일(FI-1 · 하루 안의 초안) — 다시 불러도 입력창에 남는다
    listChatFiles(ctx, null),
  ])

  // 범위 — `?q=` 는 워크스페이스 전체(QA-0 ②) · `?page=` 가 이긴다 · 아니면 연 대화의 범위에서 지금 볼 수 있는 출처(그 페이지를 볼 수 있을
  // 때 · 그 팀스페이스의 멤버일 때 — QA-4: 여럿이면 볼 수 있는 것만 남기고 뺀 수를 화면이 한 번 말한다) · 아니면 워크스페이스 전체
  let picks: ChatScopePick[] = []
  let dropped = 0
  if (askParam === null && scopePage !== null) picks = [{ kind: 'page', id: scopePage.id, title: scopePage.title }]
  else if (opened !== null) ({ picks, dropped } = viewableScopePicks(opened.scopeItems))

  return (
    <ChatView
      // 연 대화 · 범위 · 검색에서 물은 글이 바뀌면 화면 상태를 새로 시작한다(같은 화면 안의 이동)
      key={`${opened?.id ?? 'new'}:${picks.map((p) => p.id).join(',')}:${askParam ?? ''}`}
      workspaceId={workspaceId}
      initialQuestion={askParam}
      teamspaces={teamspaces.map((t) => ({ id: t.id, name: t.name }))}
      teamspaceScopeAllowed={teamspaceScopeAllowed}
      entry={{ state: entry.state, canManage: entry.canManage }}
      initialSessions={sessions}
      opened={opened}
      initialScopePicks={picks}
      initialScopeDropped={dropped}
      instructions={{ title: instructions?.title ?? null, state: instructions?.state ?? 'none' }}
      models={models}
      initialDrafts={drafts ?? []}
    />
  )
}
