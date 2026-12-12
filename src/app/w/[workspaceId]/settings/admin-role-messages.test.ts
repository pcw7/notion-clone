/**
 * 관리 역할 화면의 문구 · 규칙 — 80번 트랙 AR-2 (F-17-13 · DOM · DB 없음)
 *
 *   ① 모든 거부 코드에 문구가 있고 서로 다르다 · 모르는 코드는 일반 문구
 *   ② 조치를 켜면 열람이 따라 켜지고 · 열람을 끄면 조치도 꺼진다
 *   ③ 지우기 전의 글은 받은 사람의 권한이 바로 사라진다고 말한다
 */

import { test } from 'node:test'
import assert from 'node:assert/strict'

import {
  ADMIN_CAP_CHOICES,
  ADMIN_ROLE_ERROR_CODES,
  ADMIN_ROLE_PLAN_REQUIRED,
  adminCapsText,
  adminRoleFailureMessage,
  deleteAdminRoleNotice,
  toggleAdminCap,
} from './admin-role-messages.ts'

test('① 모든 거부 코드에 문구가 있고 서로 다르다 · 모르는 코드는 일반 문구', () => {
  const texts = ADMIN_ROLE_ERROR_CODES.map((code) => adminRoleFailureMessage(code))
  assert.equal(ADMIN_ROLE_ERROR_CODES.length, 9)
  assert.ok(texts.every((text) => text !== '처리하지 못했습니다.' && text.length > 0))
  assert.equal(new Set(texts).size, texts.length)
  assert.equal(adminRoleFailureMessage('plan_required'), ADMIN_ROLE_PLAN_REQUIRED)
  assert.equal(adminRoleFailureMessage('oops'), '처리하지 못했습니다.')
  assert.equal(adminRoleFailureMessage(undefined), '처리하지 못했습니다.')
  assert.equal(adminRoleFailureMessage('toString'), '처리하지 못했습니다.')
})

test('② 조치를 켜면 열람이 따라 켜지고 · 열람을 끄면 조치도 꺼진다 · 차례는 고정이다', () => {
  assert.deepEqual(toggleAdminCap([], 'content.moderate', true), ['content.read', 'content.moderate'])
  assert.deepEqual(toggleAdminCap(['content.read', 'content.moderate'], 'content.read', false), [])
  assert.deepEqual(toggleAdminCap(['content.read', 'content.moderate'], 'content.moderate', false), ['content.read'])
  assert.deepEqual(toggleAdminCap(['analytics.read'], 'audit.read', true), ['audit.read', 'analytics.read'])
  assert.deepEqual(toggleAdminCap(['audit.read'], 'audit.read', false), [])
  assert.equal(ADMIN_CAP_CHOICES.length, 4)
  assert.equal(adminCapsText(['audit.read', 'analytics.read']), '감사 로그 열람 · 워크스페이스 분석')
})

test('③ 지우기 전의 글은 받은 사람의 권한이 바로 사라진다고 말한다', () => {
  assert.match(deleteAdminRoleNotice('감사 담당', 3), /받은 3명의 권한이 바로 사라집니다/)
  assert.doesNotMatch(deleteAdminRoleNotice('감사 담당', 0), /사라집니다/)
})
