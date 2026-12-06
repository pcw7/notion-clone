/**
 * AI 조사 — 화면 문구 (RS-2 · F-10-10 · DB 없음)
 *
 *   단계 → 진행 → 줄 · 접힌 요약 · 질의 칩(원래 질문 제외)
 */

import { test } from 'node:test'
import assert from 'node:assert/strict'

import { researchAdvance, researchQueryChips, researchStart, researchSteps, researchSummary, RESEARCH_COST_NOTE } from './research-messages.ts'

test('★ 단계가 차례로 쌓인다 — 질문을 나누는 중 → 찾는 중 → 보고서를 쓰는 중', () => {
  const start = researchStart()
  assert.deepEqual(researchSteps(start).map((s) => s.text), ['질문을 나누는 중…'])
  const search = researchAdvance(start, { stage: 'search', queries: ['알파', '마감', '일정'] })
  assert.deepEqual(researchSteps(search).map((s) => s.text), ['질문을 나누는 중…', '찾는 중 — 질의 3개'])
  assert.deepEqual(researchQueryChips(search), ['마감', '일정'])
  const write = researchAdvance(search, { stage: 'write', pages: 9 })
  assert.deepEqual(researchSteps(write).map((s) => s.text), ['질문을 나누는 중…', '찾는 중 — 질의 3개', '보고서를 쓰는 중 — 페이지 9개'])
  assert.deepEqual(researchSteps(write).map((s) => s.active), [false, false, true])
  assert.equal(researchAdvance(write, { stage: 'expand' }).phase, 'expand')
})

test('접힌 요약 — 질의 · 페이지 수 · 근거가 없으면(write 없음) 질의 수만 · 질의 전이면 없다', () => {
  assert.equal(researchSummary(researchStart()), null)
  const search = researchAdvance(researchStart(), { stage: 'search', queries: ['알파'] })
  assert.equal(researchSummary(search), '질의 1개로 찾아봄')
  assert.deepEqual(researchQueryChips(search), [])
  assert.equal(researchSummary(researchAdvance(search, { stage: 'write', pages: 4 })), '질의 1개 · 페이지 4개로 조사함')
})

test('응답 수 문구', () => assert.equal(RESEARCH_COST_NOTE, '조사는 응답 2회를 씁니다'))
