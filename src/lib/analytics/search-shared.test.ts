/**
 * 검색어의 정규화 · 클릭률 · 1인당 AI 작업 · 검색 CSV (61번 트랙 조회 분석 VA-5 · F-17-02 · 순수)
 *
 * 정본: 00-canonical-data-model.md §3.8 [보강 VA-0] [VA-5] ① ③ ④
 */

import { test } from 'node:test'
import assert from 'node:assert/strict'

import { SEARCH_CSV_HEADER, searchCsv, searchCsvFilename } from './search-csv.ts'
import { actionsPerMember, clickRatePercent, normalizeSearchTerm, SEARCH_TERM_MAX } from './search-shared.ts'

test('정규화 — 공백을 접고 · 양끝을 자르고 · 소문자 · NFC · 제어 문자는 공백 · 두 글자 미만과 글이 아닌 값은 null', () => {
  assert.equal(normalizeSearchTerm('  Q3   회의록\tPLAN \n'), 'q3 회의록 plan')
  assert.equal(normalizeSearchTerm('회의록'.normalize('NFD')), '회의록')
  assert.equal(normalizeSearchTerm('회의록'.normalize('NFD'))?.length, 3, '모아 쓴 세 글자')
  assert.equal(normalizeSearchTerm('a\u0000b'), 'a b')
  assert.equal(normalizeSearchTerm('회의'), '회의')
  for (const bad of ['', '   ', '회', ' a ', '\u0000x', null, undefined, 42, ['회의록']]) assert.equal(normalizeSearchTerm(bad), null, JSON.stringify(bad))
  // 상한 — 코드 포인트로 200 · 잘린 끝의 공백은 다시 자른다
  assert.equal([...normalizeSearchTerm('가'.repeat(250))!].length, SEARCH_TERM_MAX)
  assert.equal(normalizeSearchTerm(`${'가'.repeat(199)} 나`), '가'.repeat(199))
  assert.equal([...normalizeSearchTerm('😀'.repeat(201))!].length, SEARCH_TERM_MAX, '이모지는 한 글자(코드 포인트)')
})

test('클릭률 — 연 검색 / 검색 · 반올림한 정수 % · 검색이 없으면 0', () => {
  assert.equal(clickRatePercent(1, 3), 33)
  assert.equal(clickRatePercent(2, 3), 67)
  assert.equal(clickRatePercent(2, 5), 40)
  assert.equal(clickRatePercent(4, 4), 100)
  assert.equal(clickRatePercent(0, 7), 0)
  assert.equal(clickRatePercent(0, 0), 0)
})

test('1인당 AI 작업 — 소수 한 자리 · 쓴 사람이 없으면 0', () => {
  assert.equal(actionsPerMember(5, 2), 2.5)
  assert.equal(actionsPerMember(10, 3), 3.3)
  assert.equal(actionsPerMember(0, 0), 0)
})

test('검색 CSV — 머리 · 읽기의 차례 그대로 · 클릭률 · 검색어의 수식을 막는다 · 파일 이름', () => {
  const csv = searchCsv([
    { query: '분기 보고서', searches: 4, searchers: 2, opened: 3 },
    { query: '=hyperlink("x")', searches: 2, searchers: 2, opened: 0 },
    { query: '@멘션', searches: 2, searchers: 2, opened: 1 },
  ])
  assert.ok(csv.startsWith('﻿'), 'BOM')
  const lines = csv.slice(1).split('\r\n').filter((l) => l !== '')
  assert.equal(lines[0], SEARCH_CSV_HEADER.join(','))
  assert.equal(lines[1], '분기 보고서,4,2,3,75')
  assert.ok(!/^=|^"=/.test(lines[2]!), lines[2])
  assert.ok(lines[2]!.includes(`'=hyperlink`), lines[2])
  assert.ok(lines[3]!.startsWith(`'@멘션`), lines[3])
  assert.equal(searchCsvFilename(90), 'search-analytics-90d.csv')
})
