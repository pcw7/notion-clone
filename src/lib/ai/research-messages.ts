/**
 * AI 조사 — 화면의 문구 (RS-2 · F-10-10 · 브라우저 · DB 없음)
 *
 * 정본: 00-canonical-data-model.md §3.10 [보강 RS-2]
 *
 * 순수 모듈 — 서버가 보내는 단계(`stage` 사건 · RS-1)를 화면의 진행(`ResearchProgress`)으로 쌓고, 단계마다 문구를 만든다.
 */

import { RESEARCH_RESPONSES, type ResearchProgress, type ResearchStage } from './chat-shared.ts'

/** 조사를 켠 입력칸의 자리 글. */
export const RESEARCH_PLACEHOLDER = '조사할 질문을 적어 주세요'
/** 켜 둔 동안 입력칸 곁의 한 줄 — 조사 하나가 쓰는 응답 수. */
export const RESEARCH_COST_NOTE = `조사는 응답 ${RESEARCH_RESPONSES}회를 씁니다`
/** 그림이 붙어 있어 켤 수 없을 때의 까닭. */
export const RESEARCH_LOCKED_NOTE = '그림이 붙어 있으면 조사할 수 없습니다'
/** 켜기 단추의 글. */
export const RESEARCH_TOGGLE_LABEL = '조사'

/** 보내는 순간의 진행 — 서버의 첫 단계가 오기 전에도 "질문을 나누는 중" 이 보인다. */
export const researchStart = (): ResearchProgress => ({ phase: 'expand', queries: [], pages: null })

/** 단계 사건 하나를 진행에 쌓는다 — 앞 단계의 것(질의)은 남는다. */
export function researchAdvance(prev: ResearchProgress, ev: ResearchStage): ResearchProgress {
  if (ev.stage === 'expand') return { ...prev, phase: 'expand' }
  if (ev.stage === 'search') return { ...prev, phase: 'search', queries: ev.queries }
  return { ...prev, phase: 'write', pages: ev.pages }
}

export type ResearchStep = { readonly key: 'expand' | 'search' | 'write'; readonly text: string; readonly active: boolean; readonly chips: readonly string[] }

/** 질의를 칩으로 보일 몫 — 원래 질문(맨 앞)은 뺀다. */
export const researchQueryChips = (p: ResearchProgress): readonly string[] => p.queries.slice(1)

/** 지금까지 온 단계의 줄들(차례대로) — 마지막이 지금 하는 것. */
export function researchSteps(p: ResearchProgress): readonly ResearchStep[] {
  const steps: ResearchStep[] = [{ key: 'expand', text: '질문을 나누는 중…', active: p.phase === 'expand', chips: [] }]
  if (p.phase === 'search' || p.phase === 'write') {
    steps.push({ key: 'search', text: `찾는 중 — 질의 ${p.queries.length}개`, active: p.phase === 'search', chips: researchQueryChips(p) })
  }
  if (p.phase === 'write') steps.push({ key: 'write', text: `보고서를 쓰는 중 — 페이지 ${p.pages ?? 0}개`, active: true, chips: [] })
  return steps
}

/** 답 글이 온 뒤(또는 끝난 뒤)에 남는 접힌 한 줄 — `write` 가 없었으면(근거 없음) 질의 수만. 질의가 아직 없으면 null. */
export function researchSummary(p: ResearchProgress): string | null {
  if (p.queries.length === 0) return null
  return p.pages === null ? `질의 ${p.queries.length}개로 찾아봄` : `질의 ${p.queries.length}개 · 페이지 ${p.pages}개로 조사함`
}
