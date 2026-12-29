/**
 * 공개 페이지 복제 화면의 주소 — DU-2 (순수)
 */

import { test } from 'node:test'
import assert from 'node:assert/strict'

import { duplicateScreenPath, isDuplicateScreenPath } from './duplicate-path.ts'

test('주소 — 루트는 질의 없이 · 하위는 ?page=', () => {
  assert.equal(duplicateScreenPath('tok', undefined), '/p/tok/duplicate')
  assert.equal(duplicateScreenPath('tok', 'r', 'r'), '/p/tok/duplicate')
  assert.equal(duplicateScreenPath('tok', 'c', 'r'), '/p/tok/duplicate?page=c')
})

test('★ 틀을 막는 경로 — 복제 화면만', () => {
  for (const path of ['/p/tok/duplicate', '/p/tok/duplicate/', '/p/tok/dupl%69cate']) assert.equal(isDuplicateScreenPath(path), true, path)
  for (const path of ['/p/tok', '/p/tok/report', '/p/tok/duplicate/x', '/p/duplicate', '/s/a/duplicate', '/w/duplicate', '/p/tok/%E0%A4%A']) {
    assert.equal(isDuplicateScreenPath(path), false, path)
  }
})
