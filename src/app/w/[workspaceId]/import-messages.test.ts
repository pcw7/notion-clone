/**
 * 가져오기의 문구 — 잔여 묶음 8m-1 (DOM · DB 없음)
 *
 *   ① 거부 코드마다 다른 말 · 파일 이름 · 상한을 싣는다 · 모르는 코드는 일반 문구
 *   ② 옮기지 못한 것의 요약 — 있는 것만 · 없으면 빈 문자열
 *   ③ 건너뛴 항목 — 서버의 이유마다 다른 말(목록은 타입이 강제한다 · 8m-2b 의 이미지 사유 포함)
 */

import { test } from 'node:test'
import assert from 'node:assert/strict'

import type { ImportSkipReason } from '../../../lib/import/import.ts'
import { databaseSummary, IMPORT_ACCEPT, importFailureMessage, importedNotice, lossesSummary, skipReasonLabel, skippedNotice } from './import-messages.ts'

test('① 거부 코드마다 다른 말 · 파일 이름 · 상한', () => {
  const codes = ['no_files', 'too_many_files', 'unsupported_type', 'too_large', 'invalid_encoding', 'invalid_zip', 'not_found', 'too_deep',
    'invalid_csv', 'too_many_rows', 'too_many_columns', 'too_many_cells', 'value_too_long', 'doc_too_large', 'invalid_docx', 'docx_protected']
  assert.equal(new Set(codes.map((c) => importFailureMessage(c))).size, codes.length)
  assert.equal(importFailureMessage('oops'), '가져오지 못했습니다.')
  assert.ok(importFailureMessage('too_large', 'big.md', 5 * 1024 * 1024).includes('big.md — '))
  assert.ok(importFailureMessage('too_large', 'big.md', 5 * 1024 * 1024).includes('5 MB'))
  assert.equal(importedNotice(3), '3개 페이지를 가져왔습니다.')
  // 옛 Word 형식(WD-1) — 까닭을 말한다
  assert.ok(importFailureMessage('unsupported_type', '보고.DOC').includes('옛 Word 형식(.doc)'))
  assert.ok(IMPORT_ACCEPT.split(',').includes('.docx'))
  assert.equal(
    lossesSummary({ comments: 2, revisions: 1, headers: 2, textboxes: 1, shapes: 1, equations: 1 }),
    '옮기지 못한 것: 주석 2개 · 변경 내역 1개 · 머리글 · 바닥글 2개 · 글상자 1개 · 도형 1개 · 수식 1개',
  )
})

test('④ CSV(CV-1) — 인코딩의 말 · 상한 · 데이터베이스 줄 · 가져온 수 · 받는 확장자', () => {
  assert.ok(['a.CSV', 'a.md'].every((f) => importFailureMessage('invalid_encoding', f).startsWith(`${f} — 글자를 읽을 수 없습니다.`)))
  assert.equal(importFailureMessage('too_many_rows', 'a.csv', 10000), 'a.csv — 행이 너무 많습니다. 한 번에 10,000행까지입니다.')
  assert.ok(importFailureMessage('value_too_long', 'a.csv', 2000).includes('2,000자'))
  assert.equal(importedNotice(0, 1), '1개 데이터베이스를 가져왔습니다.')
  assert.equal(importedNotice(2, 1), '2개 페이지와 1개 데이터베이스를 가져왔습니다.')
  assert.equal(databaseSummary({ rows: 1200, columns: 4, types: { date: 1, number: 2 } }), '행 1,200개 · 열 4개 · 숫자 2 · 날짜 1')
  assert.equal(databaseSummary({ rows: 0, columns: 1, types: {} }), '행 0개 · 열 1개')
  // ZIP(ZC-1) — 행 수 · 본문 · 파일에서 더한 행
  assert.equal(importedNotice(3, 1, 12), '3개 페이지와 1개 데이터베이스(행 12개)를 가져왔습니다.')
  assert.equal(importedNotice(0, 2, 1200), '2개 데이터베이스(행 1,200개)를 가져왔습니다.')
  assert.equal(databaseSummary({ rows: 3, columns: 2, types: {}, bodies: 2, added: 1 }), '행 3개 · 열 2개 · 본문 2개 · 파일에서 더한 행 1개')
  assert.equal(databaseSummary({ rows: 3, columns: 2, types: {}, bodies: 0, added: 0 }), '행 3개 · 열 2개')
  assert.ok(['.csv', '.tsv'].every((ext) => IMPORT_ACCEPT.split(',').includes(ext)))
})

test('② 옮기지 못한 것의 요약', () => {
  assert.equal(lossesSummary({ html: 0, images: 0, links: 0, formatting: 0 }), '')
  assert.equal(lossesSummary(null), '')
  assert.equal(lossesSummary({ html: 2, images: 1, links: 0, formatting: 0 }), '옮기지 못한 것: HTML 2개 · 이미지 1개')
  // HTML 파일의 끼워 넣기 · 입력칸은 마크다운의 HTML 과 따로 센다([보강 HI-1])
  assert.equal(lossesSummary({ html: 1, embeds: 2, images: 0, links: 0, formatting: 0 }), '옮기지 못한 것: HTML 1개 · 끼워 넣은 화면 · 입력칸 2개')
  // 표(Phase 2 1d-3)는 이제 옮긴다 — 옛 응답에 남은 키는 말하지 않는다.
  assert.equal(lossesSummary({ tables: 3, html: 0, images: 0, links: 0, formatting: 0 }), '')
})

test('③ 건너뛴 항목(8m-2a · 8m-2b) — 이유마다 다른 말 · 모르는 이유 · 요약', () => {
  // 서버의 이유를 빠짐없이 — 이유가 늘면 이 표가 타입 검사에서 막힌다.
  const every: Record<ImportSkipReason, true> = {
    unsafe_path: true,
    encrypted: true,
    unsupported_compression: true,
    corrupt: true,
    unsupported_type: true,
    duplicate: true,
    invalid_encoding: true,
    invalid_csv: true,
    value_too_long: true,
    too_many_columns: true,
    image_too_large: true,
    unreferenced: true,
    invalid_docx: true,
    docx_protected: true,
    docx_too_large: true,
  }
  const reasons = Object.keys(every)
  assert.equal(new Set(reasons.map((r) => skipReasonLabel(r))).size, reasons.length)
  assert.ok(reasons.every((r) => skipReasonLabel(r) !== '건너뜀'), '이유마다 제 말이 있다')
  // CSV 의 인코딩 거부는 "빈 페이지로 남김" 이 아니다(ZC-1)
  assert.equal(skipReasonLabel('invalid_encoding', 'a/표.CSV'), '글자를 읽을 수 없는 CSV')
  assert.ok(skipReasonLabel('invalid_encoding', 'a/글.md').includes('빈 페이지로 남김'))
  assert.equal(skipReasonLabel('oops'), '건너뜀')
  assert.equal(skippedNotice(0), '')
  assert.equal(skippedNotice(3), '건너뛴 것 3개')
})
