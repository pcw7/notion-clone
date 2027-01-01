/**
 * 감사 로그를 읽는 말 — 게시 · 공유 6d-2 (순수)
 */

import { test } from 'node:test'
import assert from 'node:assert/strict'

import { auditCsv } from './audit-csv.ts'
import { AUDIT_TYPE_LABEL, auditActor, auditDetail } from './audit-labels.ts'
import { AUDIT_EVENT_TYPES, type AuditRow } from './audit-types.ts'

const row = (type: AuditRow['type'], metadata: Record<string, unknown> = {}, extra: Partial<AuditRow> = {}): AuditRow => ({
  id: 'r',
  type,
  occurredAt: '2026-10-11T00:00:00.000Z',
  actor: { userId: 'u', name: '대표', email: 'boss@example.com' },
  target: null,
  ip: null,
  metadata,
  setting: null,
  ...extra,
})

test('종류마다 이름이 있고 겹치지 않는다', () => {
  assert.equal(new Set(AUDIT_EVENT_TYPES.map((t) => AUDIT_TYPE_LABEL[t])).size, AUDIT_EVENT_TYPES.length)
})

test('세부 한 줄 — 종류마다', () => {
  assert.equal(auditDetail(row('account.login', { authMethod: 'password', newAccount: true })), 'password · 새 계정')
  assert.equal(auditDetail(row('workspace.exported', { scope: 'page' })), '페이지')
  assert.equal(auditDetail(row('workspace.exported', { scope: 'workspace', comments: true })), '워크스페이스 전체 · 댓글 포함', 'EX-6')
  assert.equal(auditDetail(row('account.security_changed', { change: 'mfa_enabled' })), '2단계 인증을 켰다')
  assert.equal(auditDetail(row('account.security_changed', { change: 'api_token_created', name: '배포 스크립트' })), 'API 토큰을 만들었다 · 배포 스크립트', 'API-1')
  assert.equal(auditDetail(row('account.security_changed', { change: 'api_token_revoked', name: '배포 스크립트' })), 'API 토큰을 폐기했다 · 배포 스크립트')
  assert.equal(auditDetail(row('account.security_changed', { change: 'api_webhook_created', name: 'hooks.example.com/…/abc' })), 'API 웹훅을 만들었다 · hooks.example.com/…/abc', 'API-8')
  assert.equal(auditDetail(row('account.security_changed', { change: 'api_webhook_verified', name: 'h.example.com' })), 'API 웹훅을 확인했다 · h.example.com')
  assert.equal(auditDetail(row('account.security_changed', { change: 'api_webhook_deleted', name: 'h.example.com' })), 'API 웹훅을 지웠다 · h.example.com')
  assert.equal(auditDetail(row('account.security_changed', { change: 'webhook_signing_key_created', name: 'h.example.com' })), '웹훅 서명 키를 만들었다 · h.example.com', 'WH-1')
  assert.equal(auditDetail(row('account.security_changed', { change: 'webhook_signing_key_rotated', name: 'h.example.com' })), '웹훅 서명 키를 다시 만들었다 · h.example.com')
  assert.equal(auditDetail(row('workspace.member_invited', { email: 'a@b.c', role: 'member', renewed: true })), 'a@b.c · 멤버 · 다시 보냄')
  assert.equal(auditDetail(row('workspace.member_add_requested', { email: 'new@b.c' })), 'new@b.c', 'RQ-3')
  assert.equal(auditDetail(row('workspace.guest_add_requested', { email: 'g@b.c', level: 'view' })), 'g@b.c', 'RQ-4')
  assert.equal(auditDetail(row('workspace.membership_requested', {})), '', 'RQ-5')
  assert.equal(auditDetail(row('workspace.invite_link_created', { days: 7, renewed: true })), '7일 · 다시 만듦', 'IL-1')
  assert.equal(auditDetail(row('workspace.invite_link_revoked', {})), '', 'IL-1')
  assert.equal(auditDetail(row('workspace.member_joined', { role: 'member', via: 'invite_link' })), '멤버 · 초대 링크', 'IL-1')
  assert.equal(auditDetail(row('workspace.member_role_changed', { from: 'guest', to: 'member', via: 'invite_link' })), '게스트 → 멤버 · 초대 링크', 'IL-1')
  assert.equal(auditDetail(row('workspace.member_joined', { role: 'guest', via: 'access_request' })), '게스트 · 접근 요청 허락')
  assert.equal(auditDetail(row('workspace.member_role_changed', { from: 'guest', to: 'member' })), '게스트 → 멤버')
  assert.equal(auditDetail(row('workspace.member_removed', { role: 'member' })), '멤버')
  assert.equal(auditDetail(row('workspace.member_removed', { role: 'member', expired: true })), '멤버 · 기한 만료', 'TM-1')
  assert.equal(
    auditDetail(row('workspace.member_role_changed', { from: 'member', to: 'member', expiresFrom: null, expiresTo: '2027-01-31T14:59:59.999Z' })),
    '멤버 · 기한: 없음 → 2027-01-31(UTC)',
    'TM-1',
  )
  assert.equal(auditDetail(row('workspace.member_removed', { role: 'owner', left: true })), '소유자 · 스스로 나감', '스스로 나간 것(10o-3)')
  assert.equal(auditDetail(row('workspace.member_removed', { role: 'guest', reason: 'no_access' })), '게스트 · 접근하는 페이지 없음', '일괄 내보내기(GP-1)')
  assert.equal(
    auditDetail(row('workspace.setting_changed', {}, { setting: { key: 'workspace.allow_publish_sites_and_forms', before: true, after: false } })),
    'workspace.allow_publish_sites_and_forms: true → false',
  )
  assert.equal(
    auditDetail(row('workspace.setting_changed', {}, { setting: { key: 'workspace.icon', before: '', after: 'file:0123' } })),
    '워크스페이스 아이콘: 없음 → 올린 그림',
  )
  assert.equal(
    auditDetail(row('page.permission_changed', { change: 'grant', principal: { type: 'user', id: '0123456789abcdef' }, level: 'edit' })),
    '주기 — 사람 01234567 · 편집',
  )
  assert.equal(auditDetail(row('page.permission_changed', { change: 'revoke', principal: { type: 'workspace_everyone', id: null } })), '거두기 — 모든 멤버')
  assert.equal(auditDetail(row('page.publish_changed', { change: 'settings', robots: 'index', rotated: true })), '검색 엔진 노출 켬 · 주소 바꿈')
  assert.deepEqual(
    ['form_open', 'form_open_workspace', 'form_close'].map((change) => auditDetail(row('page.publish_changed', { change, viewId: 'v' }))),
    ['폼 웹 공개', '폼 워크스페이스 멤버만', '폼 닫기'],
    '폼의 공유 사건(7a-1 · 7b-1) — 빈 줄이 아니다',
  )
  assert.equal(auditDetail(row('page.publish_changed', { change: 'form_respondent_access', level: 'comment' })), '폼 응답자 권한 — 댓글')
  assert.equal(auditDetail(row('page.publish_changed', { change: 'form_respondent_access', level: null })), '폼 응답자 권한 — 없음')
  assert.equal(auditDetail(row('page.permanently_deleted', { descendants: 3 })), '하위 페이지 3개와 함께')
  // 버전 되돌리기(VH-1) — 바뀐 블록 수는 셀 수 있을 때만
  assert.equal(
    auditDetail(row('page.restored_version', { added: 1, removed: 2, changed: 3, many: false })),
    '바뀐 블록 6개(더해짐 1 · 지워짐 2 · 고쳐짐 3)',
  )
  assert.equal(auditDetail(row('page.restored_version', { added: 0, removed: 0, changed: 0, many: true })), '바뀐 블록 많음')
  assert.equal(auditDetail(row('page.restored_version', {})), '')
  assert.equal(auditDetail(row('account.security_changed', { change: 'constructor' })), 'constructor', '원형의 이름을 꺼내지 않는다')
  // 관리자 콘텐츠 검색에서 한 동작(CS-3)은 같은 이벤트에 표지가 붙는다
  const viaSearch = { admin: true, via: 'content_search' }
  assert.equal(auditDetail(row('page.permanently_deleted', { descendants: 3, ...viaSearch })), '하위 페이지 3개와 함께 · 관리자 콘텐츠 검색에서')
  assert.equal(auditDetail(row('page.permission_changed', { change: 'revoke', principal: { type: 'workspace_everyone', id: null }, ...viaSearch })), '거두기 — 모든 멤버 · 관리자 콘텐츠 검색에서')
  assert.equal(auditDetail(row('page.permanently_deleted', { descendants: 3, admin: true })), '하위 페이지 3개와 함께', 'admin 만으로는 표지가 아니다')
})

test('누가 — 이름(메일) · 없으면 시스템', () => {
  assert.equal(auditActor(row('workspace.exported')), '대표 (boss@example.com)')
  assert.equal(auditActor(row('workspace.exported', {}, { actor: { userId: null, name: null, email: null } })), '시스템')
})

test('★ 운영 조치(MN-1) — 행위자 칸은 "운영팀" · 세부는 고정 문구 · 모르는 까닭은 말없이', () => {
  const op = (type: AuditRow['type'], metadata: Record<string, unknown> = {}) => row(type, metadata, { actor: { userId: null, name: null, email: null } })
  assert.equal(auditActor(op('moderation.page_taken_down')), '운영팀')
  assert.equal(auditActor(op('moderation.publishing_unblocked')), '운영팀')
  assert.equal(auditDetail(op('moderation.page_taken_down', { reason: 'phishing' })), '피싱')
  assert.equal(auditDetail(op('moderation.page_taken_down', { reason: '아무 글' })), '', '코드가 아니면 싣지 않는다')
  assert.equal(auditDetail(op('moderation.page_reinstated')), '')
  assert.equal(
    auditDetail(op('moderation.publishing_blocked', { reason: 'spam', unpublishedPages: 3, closedForms: 1 })),
    '스팸 · 게시 3개 내림 · 폼 1개 닫음',
  )
  assert.equal(auditDetail(op('moderation.publishing_blocked', {})), '')
  assert.equal(auditDetail(op('moderation.publishing_unblocked')), '')
})

test('★ CSV — BOM · 머리 · 남이 쓴 글자의 수식은 막는다', () => {
  const csv = auditCsv([row('workspace.member_invited', { email: '=HYPERLINK("x")', role: 'member' }, { actor: { userId: 'u', name: '+악성', email: null } })])
  assert.ok(csv.startsWith('﻿시각,종류,누가,대상,세부,IP\r\n'))
  assert.ok(csv.includes(`'+악성`), '이름의 수식을 막는다')
  assert.ok(csv.includes(`"'=HYPERLINK(""x"") · 멤버"`), '세부의 수식을 막고 따옴표를 겹친다')
})
